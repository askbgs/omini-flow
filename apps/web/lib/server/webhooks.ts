import "server-only";
import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ominiflow/database";
import { AppError, createExecution, waitForWebhookResponse } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { channels, createRedis, publish, rateLimit, redis } from "@ominiflow/queue";
import { safeEqual } from "@ominiflow/shared";
import { workflowDefinitionSchema, type WorkflowNode } from "@ominiflow/workflow-engine";
import { clientIp } from "./api";

const MAX_BODY = 1024 * 1024;
const DROP_HEADERS = new Set(["cookie", "authorization", "x-webhook-secret", "proxy-authorization"]);

export async function resolveHook(path: string, isTest: boolean) {
  const hook = await prisma.webhook.findUnique({ where: { path }, include: { workflow: { include: { activeVersion: true } } } });
  if (!hook || hook.isTest !== isTest || hook.workflow.deletedAt) throw new AppError("Webhook not found", 404, "not_found");
  const wf = hook.workflow;
  let defRaw: unknown;
  if (isTest) {
    if ((await redis().exists(`omini:testlisten:${wf.id}`)) !== 1) throw new AppError("Test webhook is not listening. Click 'Listen for test event' in the editor first.", 404, "not_listening");
    defRaw = wf.draft;
  } else {
    if (wf.status !== "ACTIVE" || !wf.activeVersion) throw new AppError("Workflow is not active", 404, "inactive");
    defRaw = wf.activeVersion.definition;
  }
  const def = workflowDefinitionSchema.parse(defRaw);
  const node = def.nodes.find((n) => n.id === hook.nodeId && !n.disabled);
  if (!node) throw new AppError("Webhook trigger no longer exists", 404, "not_found");
  return { hook, wf, def, node };
}

function verifyAuth(node: WorkflowNode, req: NextRequest, raw: string) {
  const c = node.config as Record<string, any>;
  const secret = c.secret ? String(c.secret) : "";
  if (c.auth === "headerSecret" || (node.type === "trigger.email" && secret)) {
    if (!safeEqual(req.headers.get("x-webhook-secret") ?? "", secret)) throw new AppError("Invalid webhook secret", 401, "unauthorized");
  } else if (c.auth === "hmac") {
    const given = (req.headers.get("x-signature") ?? req.headers.get("x-hub-signature-256") ?? "").replace(/^sha256=/, "");
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    if (!given || !safeEqual(given, expected)) throw new AppError("Invalid signature", 401, "unauthorized");
  }
}

async function parseBody(req: NextRequest): Promise<{ raw: string; body: unknown }> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) throw new AppError("Payload too large (max 1 MB)", 413, "too_large");
  const raw = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
  if (raw.length > MAX_BODY) throw new AppError("Payload too large (max 1 MB)", 413, "too_large");
  const ct = req.headers.get("content-type") ?? "";
  if (!raw) return { raw, body: {} };
  if (ct.includes("application/json")) {
    try {
      return { raw, body: JSON.parse(raw) };
    } catch {
      throw new AppError("Invalid JSON body", 400, "bad_json");
    }
  }
  if (ct.includes("application/x-www-form-urlencoded")) return { raw, body: Object.fromEntries(new URLSearchParams(raw)) };
  return { raw, body: raw };
}

export async function handleWebhook(req: NextRequest, path: string, isTest: boolean) {
  try {
    const rl = await rateLimit(`webhook:${path}`, Number(process.env.WEBHOOK_RATE_LIMIT_PER_MIN ?? 120), 60);
    if (!rl.allowed) throw new AppError("Rate limit exceeded", 429, "rate_limited");
    const ipRl = await rateLimit(`webhook-ip:${clientIp(req)}`, 600, 60);
    if (!ipRl.allowed) throw new AppError("Rate limit exceeded", 429, "rate_limited");

    const { wf, def, node, hook } = await resolveHook(path, isTest);
    const kind = getRegistry().get(node.type, node.typeVersion)?.trigger;
    const c = node.config as Record<string, any>;
    if (kind === "webhook" && req.method !== (c.method ?? "POST")) throw new AppError(`Method ${req.method} not allowed — this webhook expects ${c.method ?? "POST"}`, 405, "method_not_allowed");
    if (kind !== "webhook" && req.method !== "POST") throw new AppError("Method not allowed", 405, "method_not_allowed");

    const { raw, body } = await parseBody(req);
    verifyAuth(node, req, raw);
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      if (!DROP_HEADERS.has(k)) headers[k] = v;
    });
    const payload = { method: req.method, headers, query: Object.fromEntries(req.nextUrl.searchParams), body, receivedAt: new Date().toISOString() };

    const exe = await createExecution({
      workspaceId: wf.workspaceId,
      workflowId: wf.id,
      versionId: isTest ? null : wf.activeVersionId,
      draftDefinition: isTest ? { ...def, name: wf.name } : undefined,
      isTest,
      triggerType: "WEBHOOK",
      startNodeId: node.id,
      triggerPayload: payload,
      triggerItems: [{ json: payload }],
    });
    if (isTest) {
      await redis().del(`omini:testlisten:${wf.id}`);
      await publish(channels.testWebhook(wf.id), { executionId: exe.id, nodeId: hook.nodeId });
    }
    const mode = c.responseMode ?? "onReceived";
    if (kind === "webhook" && (mode === "lastNode" || mode === "responseNode")) {
      const sub = createRedis();
      try {
        const resp = await waitForWebhookResponse(exe.id, Math.min(Number(c.syncTimeoutMs ?? 30_000), 120_000), sub);
        if (!resp) return NextResponse.json({ executionId: exe.id, status: "running", message: "Workflow is still running" }, { status: 202 });
        const body = resp.body;
        return typeof body === "string"
          ? new NextResponse(body, { status: resp.status, headers: resp.headers })
          : NextResponse.json(body ?? null, { status: resp.status, headers: resp.headers });
      } finally {
        sub.disconnect();
      }
    }
    return NextResponse.json({ executionId: exe.id, status: "queued" }, { status: 202 });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
