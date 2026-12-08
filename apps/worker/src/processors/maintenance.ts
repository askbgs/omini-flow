import { prisma } from "@ominiflow/database";
import { enqueueResume, enqueueExecution } from "@ominiflow/queue";
import { createLogger } from "@ominiflow/shared";

const log = createLogger("worker.maintenance");

/** Delete execution data past the retention window (default 30 days). */
export async function pruneExecutions() {
  const days = Number(process.env.EXECUTION_DATA_RETENTION_DAYS ?? 30);
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const r = await prisma.execution.deleteMany({ where: { createdAt: { lt: cutoff }, status: { in: ["SUCCESS", "FAILED", "CANCELLED"] } } });
  const s = await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const t = await prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } });
  log.info("retention cleanup", { executions: r.count, sessions: s.count, tokens: t.count, retentionDays: days });
}

/**
 * Safety net after outages: re-enqueue overdue timer waits and queued executions whose jobs
 * were lost (e.g. Redis flushed). Job ids are deterministic, so this never duplicates work.
 */
export async function recoverOrphans() {
  const overdue = await prisma.execution.findMany({
    where: { status: "WAITING", waitUntil: { lt: new Date(Date.now() - 60_000) } },
    select: { id: true, state: true },
    take: 500,
  });
  for (const e of overdue) {
    const st = (e.state ?? {}) as { completed?: object; waiting?: { external?: boolean } };
    const seq = Object.keys(st.completed ?? {}).length;
    await enqueueResume(e.id, { at: new Date(), seq, timeout: Boolean(st.waiting?.external) });
  }
  const stuckQueued = await prisma.execution.findMany({
    where: { status: "QUEUED", createdAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    select: { id: true },
    take: 500,
  });
  for (const e of stuckQueued) await enqueueExecution(e.id);
  if (overdue.length || stuckQueued.length) log.info("recovered orphans", { waits: overdue.length, queued: stuckQueued.length });
}
