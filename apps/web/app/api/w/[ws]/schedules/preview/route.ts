import { z } from "zod";
import { nextRuns, validateCron } from "@ominiflow/core";
import { scheduleToCron } from "@ominiflow/nodes";
import { workspaceRoute } from "@/lib/server/api";

/** Next execution preview for the schedule node panel. */
export const POST = workspaceRoute({}, async ({ body, workspace }) => {
  const cfg = await body(z.record(z.unknown()));
  const cron = scheduleToCron(cfg as any);
  const tz = String(cfg.timezone || workspace.timezone);
  const err = validateCron(cron, tz);
  if (err) return { cron, error: err, next: [] };
  return { cron, timezone: tz, next: nextRuns(cron, tz, 5).map((d) => d.toISOString()) };
});
