import http from "node:http";
import { Worker, type Job } from "bullmq";
import { prisma } from "@ominiflow/database";
import { createRedis, getQueue, QUEUES, redis, closeQueues, type ExecutionJob, type TriggerJob } from "@ominiflow/queue";
import { createLogger } from "@ominiflow/shared";
import { processExecution } from "./processors/execution";
import { processTrigger } from "./processors/triggers";
import { pruneExecutions, recoverOrphans } from "./processors/maintenance";

const log = createLogger("worker");
const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 5);
const lockDuration = Math.max(60_000, Number(process.env.EXECUTION_TIMEOUT_MS ?? 900_000) + 60_000);

const executionWorker = new Worker<ExecutionJob>(QUEUES.executions, (job: Job<ExecutionJob>) => processExecution(job.data), {
  connection: createRedis({ forBlocking: true }),
  concurrency,
  lockDuration,
  stalledInterval: 30_000,
  maxStalledCount: 2,
});

const triggerWorker = new Worker<TriggerJob>(QUEUES.triggers, (job: Job<TriggerJob>) => processTrigger(job.data, job.timestamp), {
  connection: createRedis({ forBlocking: true }),
  concurrency: 10,
});

const maintenanceWorker = new Worker(
  QUEUES.maintenance,
  async (job) => {
    if (job.name === "prune") await pruneExecutions();
    if (job.name === "recover") await recoverOrphans();
  },
  { connection: createRedis({ forBlocking: true }), concurrency: 1 },
);

for (const [name, w] of [["executions", executionWorker], ["triggers", triggerWorker], ["maintenance", maintenanceWorker]] as const) {
  w.on("failed", (job, err) => log.error("job failed", { queue: name, jobId: job?.id, error: err.message }));
  w.on("error", (err) => log.error("worker error", { queue: name, error: err.message }));
}

async function registerMaintenance() {
  const q = getQueue(QUEUES.maintenance);
  await q.upsertJobScheduler("prune-daily", { pattern: "30 3 * * *", tz: "UTC" }, { name: "prune" });
  await q.upsertJobScheduler("recover", { every: 5 * 60_000 }, { name: "recover" });
}

// ---------------------------------------------------------------- health endpoint
let healthy = true;
const healthServer = http.createServer(async (req, res) => {
  if (req.url !== "/health" && req.url !== "/") {
    res.writeHead(404).end();
    return;
  }
  const checks: Record<string, string> = {};
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
  } catch (e) {
    checks.database = (e as Error).message;
  }
  try {
    checks.redis = (await redis().ping()) === "PONG" ? "ok" : "unexpected";
  } catch (e) {
    checks.redis = (e as Error).message;
  }
  checks.executionWorker = executionWorker.isRunning() ? "ok" : "stopped";
  const ok = healthy && Object.values(checks).every((v) => v === "ok");
  res.writeHead(ok ? 200 : 503, { "content-type": "application/json" }).end(JSON.stringify({ ok, checks, concurrency }));
});
const healthPort = Number(process.env.PORT ?? process.env.WORKER_HEALTH_PORT ?? 8081);
healthServer.listen(healthPort, () => log.info("worker started", { concurrency, healthPort }));

registerMaintenance().catch((e) => log.error("maintenance registration failed", { error: (e as Error).message }));

// ---------------------------------------------------------------- graceful shutdown
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  healthy = false;
  log.info("shutting down — waiting for active jobs", { signal });
  const force = setTimeout(() => {
    log.warn("forced exit after timeout");
    process.exit(1);
  }, 30_000);
  try {
    // Active jobs finish; unfinished ones are re-delivered (stalled) and resume from checkpoints.
    await Promise.all([executionWorker.close(), triggerWorker.close(), maintenanceWorker.close()]);
    await closeQueues();
    await prisma.$disconnect();
    healthServer.close();
  } finally {
    clearTimeout(force);
    process.exit(0);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (e) => log.error("unhandledRejection", { error: String(e) }));
