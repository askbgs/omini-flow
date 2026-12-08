import {
  autoLayout,
  validateWorkflow,
  type NodeRegistry,
  type WorkflowDefinition,
  type WorkflowIssue,
} from "@ominiflow/workflow-engine";
import { extractJson, type AiProvider, type ChatMessage, type TokenUsage } from "./providers";

export type AssistantIntent =
  | "generate"
  | "modify"
  | "explain"
  | "debug"
  | "optimize"
  | "suggest"
  | "expression"
  | "document"
  | "auto";

export interface AssistantInput {
  provider: AiProvider;
  model?: string;
  registry: NodeRegistry;
  message: string;
  intent?: AssistantIntent;
  history?: ChatMessage[];
  currentWorkflow?: WorkflowDefinition | null;
  lastExecutionError?: { nodeName?: string; message: string } | null;
  availableCredentials?: { id: string; name: string; type: string }[];
  timezone?: string;
  signal?: AbortSignal;
}

export interface AssistantResult {
  reply: string;
  workflow: WorkflowDefinition | null;
  issues: WorkflowIssue[];
  unsupported: string[];
  missingCredentials: { nodeName: string; credentialTypes: string[] }[];
  usage: TokenUsage;
  model: string;
}

function catalogPrompt(registry: NodeRegistry): string {
  return registry
    .catalog()
    .map((n) => {
      const fields = n.fields
        .filter((f) => f.type !== "credential")
        .map((f) => `${f.name}${f.required ? "*" : ""}:${f.type}${f.options ? `(${f.options.map((o) => o.value).join("|")})` : ""}`)
        .join(", ");
      const creds = n.fields.filter((f) => f.type === "credential").map((f) => `${f.name}→${(f.credentialTypes ?? []).join("|")}`);
      const outs = n.hasDynamicOutputs ? "dynamic" : n.outputs.map((o) => o.name).join("/");
      return `- ${n.type} — ${n.name}${n.trigger ? " [TRIGGER]" : ""}: ${n.description}. inputs=${n.inputs.length} outputs=${outs}. config{ ${fields} }${creds.length ? ` credentials{ ${creds.join(", ")} }` : ""}`;
    })
    .join("\n");
}

const SYSTEM = (registry: NodeRegistry, tz: string) => `You are the OminiFlow AI workflow assistant inside a visual automation builder (similar to n8n).
You help users generate, modify, explain, debug, optimize and document workflows.

## Available nodes (ONLY these types exist)
${catalogPrompt(registry)}

## Workflow JSON format
{
  "name": string,
  "nodes": [{ "id": string, "type": <node type>, "typeVersion": 1, "name": <unique display name>, "position": {"x":0,"y":0}, "config": {...} }],
  "edges": [{ "source": <node id>, "sourceHandle": "out-<port index>", "target": <node id>, "targetHandle": "in-<port index>" }]
}
Rules:
- Exactly one trigger node as the start. Triggers have no incoming edges.
- IF node: out-0 = true, out-1 = false. Switch: out-N = rule N, last port = fallback. Merge has in-0 and in-1.
- Data from previous nodes is referenced with expressions: {{ $json.field }}, {{ $node["Node Name"].json.field }}, {{ $now }}, {{ $workflow.id }}, {{ $execution.id }}. Helpers: upper(), lower(), formatDate(date, "yyyy-MM-dd", "${tz}"), addDays(), length(), json(), get(obj,"a.b"), etc. No arbitrary JavaScript.
- Never put secrets, API keys or passwords in config. Credentials are attached by the user later.
- Workflows must be acyclic. Iterate with loop / splitInBatches nodes.
- Default timezone: ${tz}.
- If the user asks for something no node supports, say so clearly in "reply", suggest the closest alternative (usually HTTP Request against the service's API), and build the rest.

## Response format
Respond with ONE JSON object:
{ "reply": "<markdown explanation for the user>", "workflow": <full workflow JSON or null> }
Return "workflow" only when you create or change the workflow (always return the COMPLETE workflow, not a diff). For explain / debug-without-changes / documentation / expression help, set "workflow": null and put the answer in "reply".`;

export async function runAssistant(input: AssistantInput): Promise<AssistantResult> {
  const { provider, registry } = input;
  const tz = input.timezone ?? "Asia/Colombo";
  const context: string[] = [];
  if (input.currentWorkflow && input.currentWorkflow.nodes.length) {
    context.push(`Current workflow:\n${JSON.stringify(input.currentWorkflow)}`);
  }
  if (input.lastExecutionError) {
    context.push(`Last execution failed${input.lastExecutionError.nodeName ? ` at "${input.lastExecutionError.nodeName}"` : ""}: ${input.lastExecutionError.message}`);
  }
  if (input.availableCredentials?.length) {
    context.push(`Credentials available in workspace: ${input.availableCredentials.map((c) => `${c.name} (${c.type})`).join(", ")}`);
  }
  const intentLine = input.intent && input.intent !== "auto" ? `Task type: ${input.intent}.\n` : "";
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM(registry, tz) },
    ...(input.history ?? []).slice(-10),
    { role: "user", content: `${intentLine}${context.length ? context.join("\n\n") + "\n\n" : ""}Request: ${input.message}` },
  ];

  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  let model = input.model ?? provider.defaultModel;
  let lastIssues: WorkflowIssue[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await provider.chat({ model: input.model, messages, json: true, temperature: 0.2, maxTokens: 8000, signal: input.signal });
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    model = res.model;
    let parsed: { reply?: string; workflow?: unknown };
    try {
      parsed = extractJson(res.text);
    } catch {
      return { reply: res.text, workflow: null, issues: [], unsupported: [], missingCredentials: [], usage, model };
    }
    const reply = String(parsed.reply ?? "");
    if (!parsed.workflow) return { reply, workflow: null, issues: [], unsupported: [], missingCredentials: [], usage, model };

    const v = validateWorkflow(parsed.workflow, registry, { mode: "draft" });
    if (v.ok && v.definition) {
      const def = needsLayout(v.definition) ? autoLayout(v.definition) : v.definition;
      return {
        reply,
        workflow: def,
        issues: v.issues,
        unsupported: v.unknownNodeTypes,
        missingCredentials: v.missingCredentials.map((m) => ({ nodeName: m.nodeName, credentialTypes: m.credentialTypes })),
        usage,
        model,
      };
    }
    lastIssues = v.issues;
    // Ask the model to repair using the validator output (one repair round).
    messages.push({ role: "assistant", content: res.text });
    messages.push({
      role: "user",
      content: `The workflow failed validation:\n${v.issues.filter((i) => i.severity === "error").map((i) => `- ${i.message}`).join("\n")}\nReturn the corrected complete JSON object. Replace unknown node types with supported ones (e.g. http.request) and explain the limitation in "reply".`,
    });
  }
  return {
    reply: "I couldn't produce a valid workflow for this request. Validation errors:\n" + lastIssues.map((i) => `- ${i.message}`).join("\n"),
    workflow: null,
    issues: lastIssues,
    unsupported: [],
    missingCredentials: [],
    usage,
    model,
  };
}

const needsLayout = (d: WorkflowDefinition) => d.nodes.length > 1 && new Set(d.nodes.map((n) => `${n.position.x},${n.position.y}`)).size < d.nodes.length;
