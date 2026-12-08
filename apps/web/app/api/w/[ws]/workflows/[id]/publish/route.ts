import { z } from "zod";
import { audit } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { publishWorkflow } from "@/lib/server/services/workflows";

export const POST = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR" }, async ({ workspace, params, user, body, ip }) => {
  const { notes } = await body(z.object({ notes: z.string().max(500).optional() }));
  const r = await publishWorkflow(workspace.id, params.id, user.id, notes);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workflow.published", targetType: "workflow", targetId: params.id, meta: { version: r.version.version }, ip });
  return { version: { id: r.version.id, version: r.version.version, createdAt: r.version.createdAt }, issues: r.issues };
});
