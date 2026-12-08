import { z } from "zod";
import { audit } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { validateWorkflow } from "@ominiflow/workflow-engine";
import { prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow, saveDraft, softDelete } from "@/lib/server/services/workflows";

type P = { ws: string; id: string };

export const GET = workspaceRoute<P>({}, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const validation = validateWorkflow(wf.draft, getRegistry());
  const webhooks = await prisma.webhook.findMany({ where: { workflowId: wf.id }, select: { nodeId: true, path: true, method: true, isTest: true } });
  const schedules = await prisma.schedule.findMany({ where: { workflowId: wf.id }, select: { nodeId: true, cron: true, timezone: true, enabled: true, nextRunAt: true, lastRunAt: true } });
  return { workflow: wf, issues: validation.issues, webhooks, schedules };
});

export const PATCH = workspaceRoute<P>({ role: "EDITOR", limit: { key: "wf-save", limit: 240, windowSec: 60 } }, async ({ workspace, params, body }) => {
  const input = await body(
    z.object({
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(2000).nullable().optional(),
      definition: z.unknown().optional(),
      folderId: z.string().uuid().nullable().optional(),
      tags: z.array(z.string().max(40)).max(20).optional(),
      expectedUpdatedAt: z.string().optional(),
    }),
  );
  const { workflow, issues } = await saveDraft(workspace.id, params.id, input);
  return { workflow, issues };
});

export const DELETE = workspaceRoute<P>({ role: "EDITOR" }, async ({ workspace, params, user, ip }) => {
  await softDelete(workspace.id, params.id);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workflow.deleted", targetType: "workflow", targetId: params.id, ip });
  return { ok: true };
});
