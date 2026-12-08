import { z } from "zod";
import { audit } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { setActive } from "@/lib/server/services/workflows";

export const POST = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR" }, async ({ workspace, params, user, body, ip }) => {
  const { active } = await body(z.object({ active: z.boolean() }));
  const wf = await setActive(workspace.id, params.id, active);
  await audit({ workspaceId: workspace.id, userId: user.id, action: active ? "workflow.activated" : "workflow.deactivated", targetType: "workflow", targetId: params.id, ip });
  return { workflow: { id: wf.id, status: wf.status } };
});
