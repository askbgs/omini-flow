import { Queue, type JobsOptions } from "bullmq";
import IORedis, { type Redis } from "ioredis";

export type { Redis };

export const QUEUES = {
  executions: "ominiflow-executions",
  triggers: "ominiflow-triggers",
  maintenance: "ominiflow-maintenance",
} as const;

export type ExecutionJob =
  | { kind: "run"; executionId: string }
  | { kind: "resume"; executionId: string; external?: boolean; resumeItems?: { json: Record<string, unknown> }[]; timeout?: boolean };

export type TriggerJob =
  | { kind: "schedule"; scheduleId: string }
  | { kind: "poll"; workflowId: string; nodeId: string };

const g = globalThis as unknown as { __ominiRedis?: Redis; __ominiQueues?: Map<string, Queue> };

export function redisUrl() {
  return process.env.REDIS_URL || "redis://localhost:6379";
}

/** New Redis connection configured for BullMQ (auto-reconnect with backoff). */
export function createRedis(opts: { forBlocking?: boolean } = {}): Redis {
  const url = redisUrl();
  return new IORedis(url, {
    maxRetriesPerRequest: opts.forBlocking ? null : 3,
    enableReadyCheck: true,
    // Railway private networking is IPv6
    family: url.includes(".railway.internal") ? 6 : undefined,
    retryStrategy: (times) => Math.min(times * 200, 5000),
    reconnectOnError: (err) => /READONLY|ECONNRESET/.test(err.message),
  });
}

/** Shared non-blocking connection (publishing, keys). */
export function redis(): Redis {
  g.__ominiRedis ??= createRedis();
  return g.__ominiRedis;
}

export function getQueue(name: string): Queue {
  g.__ominiQueues ??= new Map();
  let q = g.__ominiQueues.get(name);
  if (!q) {
    q = new Queue(name, { connection: createRedis({ forBlocking: true }) });
    g.__ominiQueues.set(name, q);
  }
  return q;
}

const DEFAULT_JOB: JobsOptions = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 86_400 * 7 },
};

export async function enqueueExecution(executionId: string, opts: { delayMs?: number; priority?: number } = {}) {
  return getQueue(QUEUES.executions).add("run", { kind: "run", executionId } satisfies ExecutionJob, {
    ...DEFAULT_JOB,
    jobId: `run-${executionId}`,
    delay: opts.delayMs,
    priority: opts.priority,
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
  });
}

export async function enqueueResume(
  executionId: string,
  opts: { at?: Date | null; external?: boolean; resumeItems?: { json: Record<string, unknown> }[]; timeout?: boolean; seq: number },
) {
  const delay = opts.at ? Math.max(0, opts.at.getTime() - Date.now()) : 0;
  const tag = opts.timeout ? "timeout" : opts.external ? "ext" : "timer";
  return getQueue(QUEUES.executions).add(
    "resume",
    { kind: "resume", executionId, external: opts.external, resumeItems: opts.resumeItems, timeout: opts.timeout } satisfies ExecutionJob,
    { ...DEFAULT_JOB, jobId: `resume-${executionId}-${opts.seq}-${tag}`, delay, attempts: 3, backoff: { type: "exponential", delay: 2000 } },
  );
}

// --------------------------------------------------------------- schedules (BullMQ job schedulers)

export async function upsertSchedule(scheduleId: string, cron: string, tz: string, opts: { startDate?: Date | null; endDate?: Date | null } = {}) {
  return getQueue(QUEUES.triggers).upsertJobScheduler(
    `schedule-${scheduleId}`,
    { pattern: cron, tz, startDate: opts.startDate ?? undefined, endDate: opts.endDate ?? undefined },
    { name: "schedule", data: { kind: "schedule", scheduleId } satisfies TriggerJob, opts: DEFAULT_JOB },
  );
}

export async function removeSchedule(scheduleId: string) {
  return getQueue(QUEUES.triggers).removeJobScheduler(`schedule-${scheduleId}`);
}

export async function upsertPoller(workflowId: string, nodeId: string, everyMs: number) {
  return getQueue(QUEUES.triggers).upsertJobScheduler(
    `poll-${workflowId}-${nodeId}`,
    { every: everyMs },
    { name: "poll", data: { kind: "poll", workflowId, nodeId } satisfies TriggerJob, opts: DEFAULT_JOB },
  );
}

export async function removePoller(workflowId: string, nodeId: string) {
  return getQueue(QUEUES.triggers).removeJobScheduler(`poll-${workflowId}-${nodeId}`);
}

export async function listPollers(workflowId: string) {
  const all = await getQueue(QUEUES.triggers).getJobSchedulers(0, 1000);
  return all.filter((s) => s.key?.startsWith(`poll-${workflowId}-`) || s.id?.startsWith(`poll-${workflowId}-`));
}

// --------------------------------------------------------------- realtime events & control

export const channels = {
  execution: (id: string) => `omini:exec:${id}`,
  workspace: (id: string) => `omini:ws:${id}`,
  webhookResponse: (executionId: string) => `omini:whresp:${executionId}`,
  testWebhook: (workflowId: string) => `omini:testwh:${workflowId}`,
};

export type ExecutionEvent =
  | { type: "execution.started"; executionId: string; workflowId: string }
  | { type: "node.started"; executionId: string; nodeId: string }
  | { type: "node.finished"; executionId: string; nodeId: string; status: string; durationMs: number; itemCount: number; error?: string }
  | { type: "execution.finished"; executionId: string; workflowId: string; status: string; error?: string }
  | { type: "log"; executionId: string; level: string; message: string; nodeId?: string };

export async function publish(channel: string, event: unknown) {
  await redis().publish(channel, JSON.stringify(event));
}

export const cancelKey = (executionId: string) => `omini:cancel:${executionId}`;

export async function requestCancel(executionId: string) {
  await redis().set(cancelKey(executionId), "1", "EX", 86_400);
}

export async function isCancelRequested(executionId: string) {
  return (await redis().exists(cancelKey(executionId))) === 1;
}

/** Fixed-window rate limiter backed by Redis. Returns true if allowed. */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<{ allowed: boolean; remaining: number }> {
  const k = `omini:rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const n = await redis().incr(k);
  if (n === 1) await redis().expire(k, windowSec + 1);
  return { allowed: n <= limit, remaining: Math.max(0, limit - n) };
}

export async function closeQueues() {
  for (const q of g.__ominiQueues?.values() ?? []) await q.close();
  g.__ominiQueues?.clear();
  await g.__ominiRedis?.quit().catch(() => undefined);
  g.__ominiRedis = undefined;
}
