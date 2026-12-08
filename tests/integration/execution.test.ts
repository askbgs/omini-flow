import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { Worker } from "bullmq";

if (existsSync(".env")) process.loadEnvFile(".env");
process.env.ALLOW_PRIVATE_NETWORK_REQUESTS = "true";

const { prisma } = await import("@ominiflow/database");
const core = await import("@ominiflow/core");
const queue = await import("@ominiflow/queue");
const { processExecution } = await import("../../apps/worker/src/processors/execution");
const { processTrigger } = await import("../../apps/worker/src/processors/triggers");

let server: http.Server;
let base = "";
let worker: Worker;
const created: string[] = [];

async function makeWorkspace(plan = "pro") {
  const suffix = Math.random().toString(36).slice(2, 8);
  const user = await prisma.user.create({ data: { email: `it-${suffix}@example.com`, name: "IT", passwordHash: "x" } });
  const ws = await prisma.workspace.create({ data: { name: `IT ${suffix}`, slug: `it-${suffix}`, members: { create: { userId: user.id, role: "OWNER" } } } });
  await core.applyPlanChange(ws.id, plan, "manual");
  created.push(ws.id);
  return { user, ws };
}

async function publishWorkflow(workspaceId: string, definition: object) {
  const wf = await prisma.workflow.create({ data: { workspaceId, name: "IT flow", draft: definition } });
  const v = await prisma.workflowVersion.create({ data: { workflowId: wf.id, workspaceId, version: 1, definition } });
  await prisma.workflow.update({ where: { id: wf.id }, data: { activeVersionId: v.id, status: "ACTIVE" } });
  return { wf, v };
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v as T;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("timeout waiting for condition");
}

const finished = (id: string) =>
  waitFor(async () => {
    const e = await prisma.execution.findUnique({ where: { id } });
    return e && ["SUCCESS", "FAILED", "CANCELLED", "WAITING"].includes(e.status) ? e : null;
  });

const n = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, typeVersion: 1, name: id, position: { x: 0, y: 0 }, config, ...extra });
const e = (source: string, target: string, sh = "out-0") => ({ source, target, sourceHandle: sh, targetHandle: "in-0" });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.startsWith("/fail")) {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: "down" }));
      }
      res.end(JSON.stringify({ ok: true, method: req.method, auth: req.headers.authorization ?? null, echo: body ? JSON.parse(body) : null, items: [{ id: 1 }, { id: 2 }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  worker = new Worker(queue.QUEUES.executions, (job) => processExecution(job.data), { connection: queue.createRedis({ forBlocking: true }), concurrency: 4 });
});

afterAll(async () => {
  await worker?.close();
  await new Promise<void>((r) => server.close(() => r()));
  await prisma.workspace.deleteMany({ where: { id: { in: created } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "it-" } } });
  await queue.closeQueues();
  await prisma.$disconnect();
});

describe("background execution (Postgres + Redis + BullMQ)", () => {
  it("runs HTTP → IF → Set with credentials, persists node history and redacts secrets", async () => {
    const { ws, user } = await makeWorkspace();
    const cred = await core.createCredential(ws.id, user.id, { name: "API", type: "bearerToken", data: { token: "super-secret-token-123" } });
    const def = {
      nodes: [
        n("start", "trigger.manual"),
        n("http", "http.request", { method: "POST", url: `${base}/echo`, bodyType: "json", body: { hello: "{{ $workflow.name }}" } }, { credentials: { credential: cred.id } }),
        n("if", "logic.if", { conditions: { conditions: [{ left: "{{ $json.ok }}", operator: "isTrue" }] } }),
        n("set", "data.set", { fields: [{ name: "count", value: "{{ length($json.items) }}", type: "number" }] }),
      ],
      edges: [e("start", "http"), e("http", "if"), e("if", "set", "out-0")],
    };
    const { wf, v } = await publishWorkflow(ws.id, def);
    const exe = await core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    const done = await finished(exe.id);
    expect(done.status).toBe("SUCCESS");
    expect(done.nodesExecuted).toBe(4);
    const nodes = await prisma.executionNode.findMany({ where: { executionId: exe.id } });
    const http = nodes.find((x) => x.nodeId === "http")!;
    const out = (http.output as any)[0][0];
    expect(out.echo).toEqual({ hello: "IT flow" });
    expect(out.auth).toBe("Bearer [REDACTED]"); // the credential value never lands in history
    expect(JSON.stringify(nodes)).not.toContain("super-secret-token-123");
    expect((nodes.find((x) => x.nodeId === "set")!.output as any)[0][0].count).toBe(2);
  });

  it("records failures with the failing node and supports retry configuration", async () => {
    const { ws } = await makeWorkspace();
    const def = {
      nodes: [n("start", "trigger.manual"), n("http", "http.request", { url: `${base}/fail` }, { settings: { retryOnFail: true, maxTries: 2, retryBackoffMs: 50 } })],
      edges: [e("start", "http")],
    };
    const { wf, v } = await publishWorkflow(ws.id, def);
    const exe = await core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    const done = await finished(exe.id);
    expect(done.status).toBe("FAILED");
    expect((done.error as any).nodeName).toBe("http");
    expect((done.error as any).message).toMatch(/HTTP 503/);
    const node = await prisma.executionNode.findFirstOrThrow({ where: { executionId: exe.id, nodeId: "http" } });
    expect(node.attempts).toBe(2);
  });

  it("persists a Wait, then resumes it from the delayed job", async () => {
    const { ws } = await makeWorkspace();
    const def = {
      nodes: [n("start", "trigger.manual", { sampleData: { order: 9 } }), n("wait", "logic.wait", { mode: "duration", amount: 1, unit: "seconds" }), n("after", "data.set", { fields: [{ name: "resumed", value: true, type: "boolean" }] })],
      edges: [e("start", "wait"), e("wait", "after")],
    };
    const { wf, v } = await publishWorkflow(ws.id, def);
    const exe = await core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    const waiting = await finished(exe.id);
    expect(waiting.status).toBe("WAITING");
    const done = await waitFor(async () => {
      const x = await prisma.execution.findUnique({ where: { id: exe.id } });
      return x?.status === "SUCCESS" ? x : null;
    });
    const after = await prisma.executionNode.findFirstOrThrow({ where: { executionId: done.id, nodeId: "after" } });
    expect((after.output as any)[0][0]).toEqual({ order: 9, resumed: true });
  });

  it("resumes external (approval) waits with a payload", async () => {
    const { ws } = await makeWorkspace();
    const def = {
      nodes: [n("start", "trigger.manual"), n("wait", "logic.wait", { mode: "webhook" }), n("if", "logic.if", { conditions: { conditions: [{ left: "{{ $json.approved }}", operator: "isTrue" }] } }), n("ok", "logic.noop")],
      edges: [e("start", "wait"), e("wait", "if"), e("if", "ok", "out-0")],
    };
    const { wf, v } = await publishWorkflow(ws.id, def);
    const exe = await core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    expect((await finished(exe.id)).status).toBe("WAITING");
    await queue.enqueueResume(exe.id, { external: true, resumeItems: [{ json: { approved: true } }], seq: 99 });
    const done = await waitFor(async () => {
      const x = await prisma.execution.findUnique({ where: { id: exe.id } });
      return x?.status === "SUCCESS" ? x : null;
    });
    const ok = await prisma.executionNode.findFirstOrThrow({ where: { executionId: done.id, nodeId: "ok" } });
    expect(ok.status).toBe("SUCCESS");
  });

  it("queries PostgreSQL with an encrypted connection credential", async () => {
    const { ws, user } = await makeWorkspace();
    const url = new URL(process.env.DATABASE_URL!);
    const cred = await core.createCredential(ws.id, user.id, {
      name: "Local PG",
      type: "databaseConnection",
      data: { dialect: "postgres", host: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), ssl: "disable" },
    });
    expect(await core.testCredential(ws.id, cred.id)).toMatchObject({ ok: true });
    const def = {
      nodes: [n("start", "trigger.manual", { sampleData: { slug: "pro" } }), n("pg", "db.postgres", { operation: "select", table: "Plan", where: [{ column: "id", operator: "=", value: "{{ $json.slug }}" }] }, { credentials: { credential: cred.id } })],
      edges: [e("start", "pg")],
    };
    const { wf, v } = await publishWorkflow(ws.id, def);
    const exe = await core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    expect((await finished(exe.id)).status).toBe("SUCCESS");
    const pg = await prisma.executionNode.findFirstOrThrow({ where: { executionId: exe.id, nodeId: "pg" } });
    expect((pg.output as any)[0][0].name).toBe("Pro");
  });

  it("isolates tenants: a credential from another workspace cannot be used", async () => {
    const a = await makeWorkspace();
    const b = await makeWorkspace();
    const cred = await core.createCredential(a.ws.id, a.user.id, { name: "A only", type: "bearerToken", data: { token: "token-of-workspace-a" } });
    await expect(core.loadCredentialData(b.ws.id, cred.id)).rejects.toThrow(/not found/);
    const def = { nodes: [n("start", "trigger.manual"), n("http", "http.request", { url: `${base}/x` }, { credentials: { credential: cred.id } })], edges: [e("start", "http")] };
    const { wf, v } = await publishWorkflow(b.ws.id, def);
    const exe = await core.createExecution({ workspaceId: b.ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" });
    const done = await finished(exe.id);
    expect(done.status).toBe("FAILED");
    expect((done.error as any).message).toMatch(/not found or not accessible/);
  });

  it("enforces monthly execution quotas and plan features", async () => {
    const { ws } = await makeWorkspace("free");
    await prisma.usageRecord.create({ data: { workspaceId: ws.id, kind: "EXECUTION", quantity: 500 } });
    const { wf, v } = await publishWorkflow(ws.id, { nodes: [n("start", "trigger.manual")], edges: [] });
    await expect(core.createExecution({ workspaceId: ws.id, workflowId: wf.id, versionId: v.id, triggerType: "MANUAL" })).rejects.toThrow(/execution limit/);
    await expect(core.assertDefinitionAllowed(ws.id, { nodes: [n("s", "trigger.schedule", { preset: "daily" })], edges: [] } as any)).rejects.toThrow(/not included/);
  });

  it("activates schedules once and suppresses duplicate ticks", async () => {
    const { ws } = await makeWorkspace();
    const def = { nodes: [n("cron", "trigger.schedule", { preset: "daily", hour: 8, minute: 0, timezone: "Asia/Colombo" }), n("noop", "logic.noop")], edges: [e("cron", "noop")] };
    const { wf } = await publishWorkflow(ws.id, def);
    await core.activateTriggers(ws.id, wf.id, def as any);
    await core.activateTriggers(ws.id, wf.id, def as any); // idempotent
    const scheds = await prisma.schedule.findMany({ where: { workflowId: wf.id } });
    expect(scheds).toHaveLength(1);
    expect(scheds[0].cron).toBe("0 8 * * *");
    const jobs = (await queue.getQueue(queue.QUEUES.triggers).getJobSchedulers()).filter((j) => (j.key ?? j.id) === `schedule-${scheds[0].id}`);
    expect(jobs).toHaveLength(1);
    const firedAt = Date.now();
    await processTrigger({ kind: "schedule", scheduleId: scheds[0].id }, firedAt);
    await processTrigger({ kind: "schedule", scheduleId: scheds[0].id }, firedAt); // duplicate delivery
    const exes = await prisma.execution.findMany({ where: { workflowId: wf.id } });
    expect(exes).toHaveLength(1);
    expect(exes[0].triggerType).toBe("SCHEDULE");
    expect((await finished(exes[0].id)).status).toBe("SUCCESS");
    await core.deactivateTriggers(wf.id, def as any);
    expect((await prisma.schedule.findFirstOrThrow({ where: { workflowId: wf.id } })).enabled).toBe(false);
  });
});
