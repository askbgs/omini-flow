import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, assertAiQuota, recordUsage } from "@ominiflow/core";
import { availableProviders, createProvider, defaultProviderId, runAssistant, type AiProviderId, type ChatMessage } from "@ominiflow/ai";
import { getRegistry } from "@ominiflow/nodes";
import { workflowDefinitionSchema } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";

const schema = z.object({
  message: z.string().trim().min(1).max(8000),
  intent: z.enum(["auto", "generate", "modify", "explain", "debug", "optimize", "suggest", "expression", "document"]).default("auto"),
  workflowId: z.string().uuid().optional(),
  definition: z.unknown().optional(),
  conversationId: z.string().uuid().optional(),
  provider: z.enum(["openai", "anthropic", "gemini"]).optional(),
  model: z.string().max(100).optional(),
});

export const GET = workspaceRoute({}, async ({ workspace, req }) => {
  const workflowId = req.nextUrl.searchParams.get("workflowId");
  const convo = workflowId
    ? await prisma.aIConversation.findFirst({ where: { workspaceId: workspace.id, workflowId }, orderBy: { createdAt: "desc" }, include: { messages: { orderBy: { createdAt: "asc" }, take: 100 } } })
    : null;
  return { providers: availableProviders(), defaultProvider: defaultProviderId(), conversation: convo };
});

/**
 * AI workflow assistant. The model only PROPOSES a validated workflow JSON; it never runs
 * anything. The user reviews the proposal on the canvas and applies / tests / publishes it.
 */
export const POST = workspaceRoute({ role: "EDITOR", limit: { key: "ai-assistant", limit: 30, windowSec: 300 } }, async ({ workspace, user, body }) => {
  const input = await body(schema);
  await assertAiQuota(workspace.id);
  const providerId = (input.provider ?? defaultProviderId()) as AiProviderId | null;
  if (!providerId) throw new AppError("No AI provider is configured. Set OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY on the server.", 400, "no_provider");

  let current = null;
  if (input.definition) current = workflowDefinitionSchema.parse(input.definition);
  else if (input.workflowId) {
    const wf = await prisma.workflow.findFirst({ where: { id: input.workflowId, workspaceId: workspace.id, deletedAt: null } });
    if (wf) current = workflowDefinitionSchema.parse(wf.draft);
  }
  let lastError = null;
  if (input.workflowId) {
    const failed = await prisma.execution.findFirst({ where: { workspaceId: workspace.id, workflowId: input.workflowId, status: "FAILED" }, orderBy: { createdAt: "desc" }, select: { error: true } });
    if (failed?.error) lastError = { message: String((failed.error as any).message ?? ""), nodeName: (failed.error as any).nodeName };
  }

  let convo = input.conversationId ? await prisma.aIConversation.findFirst({ where: { id: input.conversationId, workspaceId: workspace.id } }) : null;
  convo ??= await prisma.aIConversation.create({ data: { workspaceId: workspace.id, workflowId: input.workflowId, userId: user.id, title: input.message.slice(0, 80) } });
  const prior = await prisma.aIMessage.findMany({ where: { conversationId: convo.id }, orderBy: { createdAt: "asc" }, take: 20 });
  const history: ChatMessage[] = prior.map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  const credentials = await prisma.credential.findMany({ where: { workspaceId: workspace.id, deletedAt: null }, select: { id: true, name: true, type: true } });
  const result = await runAssistant({
    provider: createProvider({ provider: providerId }),
    model: input.model,
    registry: getRegistry(),
    message: input.message,
    intent: input.intent,
    history,
    currentWorkflow: current,
    lastExecutionError: input.intent === "debug" || input.intent === "auto" ? lastError : null,
    availableCredentials: credentials,
    timezone: workspace.timezone,
  });
  const tokens = result.usage.inputTokens + result.usage.outputTokens;
  await recordUsage(workspace.id, "AI_TOKENS", tokens, undefined, { source: "assistant", provider: providerId, model: result.model });
  await prisma.aIMessage.createMany({
    data: [
      { conversationId: convo.id, role: "user", content: input.message },
      { conversationId: convo.id, role: "assistant", content: result.reply, proposal: (result.workflow as object) ?? undefined, tokensIn: result.usage.inputTokens, tokensOut: result.usage.outputTokens },
    ],
  });
  return { conversationId: convo.id, ...result };
});
