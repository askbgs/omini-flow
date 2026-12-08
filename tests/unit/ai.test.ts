import { describe, expect, it } from "vitest";
import { createProvider, extractJson, runAssistant, type AiProvider, type ChatRequest } from "@ominiflow/ai";
import { createRegistry } from "@ominiflow/nodes";

const registry = createRegistry();

/** Scripted provider: returns the queued responses in order and records requests. */
function fakeProvider(responses: string[]): AiProvider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    id: "anthropic",
    defaultModel: "fake-model",
    requests,
    async chat(req) {
      requests.push(req);
      return { text: responses.shift() ?? "{}", model: "fake-model", provider: "anthropic", usage: { inputTokens: 100, outputTokens: 50 } };
    },
    embed: async () => ({ vectors: [], model: "x", usage: { inputTokens: 0, outputTokens: 0 } }),
    generateImage: async () => ({ images: [], model: "x" }),
  };
}

const goodWorkflow = {
  name: "Daily news",
  nodes: [
    { id: "t", type: "trigger.schedule", typeVersion: 1, name: "Every day 8 AM", position: { x: 0, y: 0 }, config: { preset: "daily", hour: 8, minute: 0, timezone: "Asia/Colombo" } },
    { id: "h", type: "http.request", typeVersion: 1, name: "Fetch RSS", position: { x: 0, y: 0 }, config: { url: "https://example.com/rss" } },
    { id: "s", type: "ai.summarize", typeVersion: 1, name: "Summarize", position: { x: 0, y: 0 }, config: { provider: "anthropic", text: "{{ $json.body }}" } },
  ],
  edges: [
    { source: "t", target: "h", sourceHandle: "out-0", targetHandle: "in-0" },
    { source: "h", target: "s", sourceHandle: "out-0", targetHandle: "in-0" },
  ],
};

describe("AI workflow assistant", () => {
  it("returns a validated, auto-laid-out workflow and includes the node catalog in the prompt", async () => {
    const p = fakeProvider([JSON.stringify({ reply: "Here is your workflow", workflow: goodWorkflow })]);
    const r = await runAssistant({ provider: p, registry, message: "Every day at 8 AM summarize the news" });
    expect(r.workflow?.nodes).toHaveLength(3);
    expect(new Set(r.workflow!.nodes.map((n) => n.position.x)).size).toBe(3); // laid out left→right
    expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
    const system = p.requests[0].messages[0].content;
    expect(system).toContain("trigger.schedule");
    expect(system).toContain("ai.summarize");
    expect(p.requests[0].json).toBe(true);
  });

  it("asks the model to repair invalid output using validator errors", async () => {
    const bad = { ...goodWorkflow, nodes: [...goodWorkflow.nodes, { id: "x", type: "telegram.send", typeVersion: 1, name: "Send", position: { x: 0, y: 0 }, config: {} }], edges: [...goodWorkflow.edges, { source: "s", target: "x" }] };
    const p = fakeProvider([JSON.stringify({ reply: "v1", workflow: bad }), JSON.stringify({ reply: "Telegram has no dedicated node; use HTTP Request.", workflow: goodWorkflow })]);
    const r = await runAssistant({ provider: p, registry, message: "send to telegram" });
    expect(p.requests).toHaveLength(2);
    expect(p.requests[1].messages.at(-1)!.content).toMatch(/Unknown node type "telegram.send"/);
    expect(r.workflow).not.toBeNull();
    expect(r.reply).toMatch(/HTTP Request/);
  });

  it("never returns an invalid workflow", async () => {
    const p = fakeProvider([JSON.stringify({ reply: "x", workflow: { nodes: [{ id: "a", type: "nope" }], edges: [] } }), JSON.stringify({ reply: "y", workflow: { nodes: [{ id: "a", type: "nope" }], edges: [] } })]);
    const r = await runAssistant({ provider: p, registry, message: "?" });
    expect(r.workflow).toBeNull();
    expect(r.reply).toMatch(/couldn't produce a valid workflow/);
  });

  it("answers explain/debug requests without a workflow", async () => {
    const p = fakeProvider(["```json\n" + JSON.stringify({ reply: "The HTTP node failed because…", workflow: null }) + "\n```"]);
    const r = await runAssistant({ provider: p, registry, message: "why did it fail", intent: "debug", lastExecutionError: { nodeName: "Fetch RSS", message: "HTTP 503" }, currentWorkflow: goodWorkflow as any });
    expect(r.workflow).toBeNull();
    expect(p.requests[0].messages.at(-1)!.content).toContain('Last execution failed at "Fetch RSS": HTTP 503');
  });
});

describe("AI provider adapters", () => {
  const capture = () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = url.includes("anthropic")
        ? { content: [{ type: "text", text: "hi" }], usage: { input_tokens: 3, output_tokens: 1 }, model: "claude-x" }
        : url.includes("googleapis")
          ? { candidates: [{ content: { parts: [{ text: "hi" }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1 } }
          : { choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 3, completion_tokens: 1 }, model: "gpt-x" };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };

  it.each(["openai", "anthropic", "gemini"] as const)("%s: maps request and usage", async (provider) => {
    const { calls, fetchImpl } = capture();
    const p = createProvider({ provider, apiKey: "test-key-123456", fetchImpl });
    const r = await p.chat({ messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hello" }], maxTokens: 10 });
    expect(r.text).toBe("hi");
    expect(r.usage).toEqual({ inputTokens: 3, outputTokens: 1 });
    const body = JSON.parse(String(calls[0].init.body));
    if (provider === "anthropic") expect(body.system).toBe("be brief");
    if (provider === "gemini") expect(body.systemInstruction.parts[0].text).toBe("be brief");
    if (provider === "openai") expect(body.messages[0]).toEqual({ role: "system", content: "be brief" });
    expect(JSON.stringify(calls[0].init.headers)).toContain("test-key-123456");
  });

  it("surfaces provider errors and requires a key", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 })) as unknown as typeof fetch;
    await expect(createProvider({ provider: "anthropic", apiKey: "k-123456789", fetchImpl }).chat({ messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/invalid x-api-key/);
    delete process.env.OPENAI_API_KEY;
    expect(() => createProvider({ provider: "openai" })).toThrow(/No API key/);
    expect(extractJson('noise {"a": 1} trailing')).toEqual({ a: 1 });
  });
});
