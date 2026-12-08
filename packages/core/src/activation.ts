import parser from "cron-parser";
import { prisma } from "@ominiflow/database";
import { removePoller, removeSchedule, upsertPoller, upsertSchedule } from "@ominiflow/queue";
import { getRegistry, scheduleToCron } from "@ominiflow/nodes";
import { randomToken } from "@ominiflow/shared";
import type { WorkflowDefinition, WorkflowNode } from "@ominiflow/workflow-engine";
import { assertFeature } from "./billing";
import { AppError } from "./errors";

const TRIGGER_FEATURE: Record<string, [string, string]> = {
  schedule: ["schedule", "Scheduled triggers"],
  polling: ["polling", "Polling triggers"],
  email: ["email", "Email triggers"],
  form: ["form", "Form triggers"],
  webhook: ["webhook", "Webhook triggers"],
};

export function nextRuns(cron: string, tz: string, count = 5, from = new Date()): Date[] {
  const it = parser.parseExpression(cron, { tz, currentDate: from });
  return Array.from({ length: count }, () => it.next().toDate());
}

export function validateCron(cron: string, tz: string): string | null {
  try {
    parser.parseExpression(cron, { tz });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Ensure a stable webhook path exists for a trigger node (test or production). */
export async function ensureWebhook(workspaceId: string, workflowId: string, node: WorkflowNode, isTest: boolean) {
  const method = String((node.config as Record<string, unknown>).method ?? "POST");
  const existing = await prisma.webhook.findUnique({ where: { workflowId_nodeId_isTest: { workflowId, nodeId: node.id, isTest } } });
  if (existing) {
    if (existing.method !== method) await prisma.webhook.update({ where: { id: existing.id }, data: { method } });
    return existing;
  }
  return prisma.webhook.create({ data: { workspaceId, workflowId, nodeId: node.id, isTest, method, path: randomToken(18) } });
}

/** Feature checks for nodes used by a definition (plan enforcement before publish/activate). */
export async function assertDefinitionAllowed(workspaceId: string, def: WorkflowDefinition) {
  const reg = getRegistry();
  for (const n of def.nodes) {
    const d = reg.get(n.type, n.typeVersion);
    if (!d || n.disabled) continue;
    if (d.trigger && TRIGGER_FEATURE[d.trigger]) await assertFeature(workspaceId, ...TRIGGER_FEATURE[d.trigger]);
    if (d.requiresFeature) await assertFeature(workspaceId, d.requiresFeature, `${d.name} (AI nodes)`);
  }
}

/**
 * Register triggers for the active version: production webhooks, BullMQ job schedulers
 * for cron schedules (deduplicated by scheduler id — restarts cannot double-schedule),
 * and pollers. Removes triggers for nodes that no longer exist.
 */
export async function activateTriggers(workspaceId: string, workflowId: string, def: WorkflowDefinition) {
  const reg = getRegistry();
  await assertDefinitionAllowed(workspaceId, def);
  const triggerNodes = def.nodes.filter((n) => !n.disabled && reg.get(n.type, n.typeVersion)?.trigger);
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  const keepSchedules = new Set<string>();
  const keepPollers = new Set<string>();

  for (const n of triggerNodes) {
    const kind = reg.get(n.type, n.typeVersion)!.trigger;
    const c = n.config as Record<string, any>;
    if (kind === "webhook" || kind === "form" || kind === "email") {
      await ensureWebhook(workspaceId, workflowId, n, false);
    } else if (kind === "schedule") {
      const cron = scheduleToCron(c);
      const tz = c.timezone || ws.timezone;
      const err = validateCron(cron, tz);
      if (err) throw new AppError(`Invalid schedule on "${n.name}": ${err}`);
      const startAt = c.startAt ? new Date(c.startAt) : null;
      const endAt = c.endAt ? new Date(c.endAt) : null;
      const sched = await prisma.schedule.upsert({
        where: { workflowId_nodeId: { workflowId, nodeId: n.id } },
        update: { cron, timezone: tz, startAt, endAt, enabled: true, nextRunAt: nextRuns(cron, tz, 1, startAt && startAt > new Date() ? startAt : new Date())[0] },
        create: { workspaceId, workflowId, nodeId: n.id, cron, timezone: tz, startAt, endAt, enabled: true, nextRunAt: nextRuns(cron, tz, 1)[0] },
      });
      await upsertSchedule(sched.id, cron, tz, { startDate: startAt, endDate: endAt });
      keepSchedules.add(n.id);
    } else if (kind === "polling") {
      await upsertPoller(workflowId, n.id, Number(c.intervalMinutes ?? 5) * 60_000);
      keepPollers.add(n.id);
    }
  }

  const schedules = await prisma.schedule.findMany({ where: { workflowId } });
  for (const s of schedules) {
    if (!keepSchedules.has(s.nodeId)) {
      await removeSchedule(s.id);
      await prisma.schedule.update({ where: { id: s.id }, data: { enabled: false, nextRunAt: null } });
    }
  }
  const prodHooks = await prisma.webhook.findMany({ where: { workflowId, isTest: false } });
  const triggerIds = new Set(triggerNodes.map((n) => n.id));
  for (const h of prodHooks) if (!triggerIds.has(h.nodeId)) await prisma.webhook.delete({ where: { id: h.id } });
  for (const n of def.nodes) {
    if (reg.get(n.type, n.typeVersion)?.trigger === "polling" && !keepPollers.has(n.id)) await removePoller(workflowId, n.id);
  }
}

/** Stop schedules and pollers. Webhook URLs stay reserved but reject requests while inactive. */
export async function deactivateTriggers(workflowId: string, def?: WorkflowDefinition | null) {
  const schedules = await prisma.schedule.findMany({ where: { workflowId } });
  for (const s of schedules) {
    await removeSchedule(s.id);
    await prisma.schedule.update({ where: { id: s.id }, data: { enabled: false, nextRunAt: null } });
  }
  for (const n of def?.nodes ?? []) {
    if (getRegistry().get(n.type, n.typeVersion)?.trigger === "polling") await removePoller(workflowId, n.id);
  }
}
