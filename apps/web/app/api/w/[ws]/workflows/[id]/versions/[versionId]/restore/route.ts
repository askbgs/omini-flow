import { audit } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { restoreVersion } from "@/lib/server/services/workflows";

/** Restore a version into the draft. Production keeps running the active version until you publish. */
export const POST = workspaceRoute<{ ws: string; id: string; versionId: string }>({ role: "EDITOR" }, async ({ workspace, params, user, ip }) => {
  const wf = await restoreVersion(workspace.id, params.id, params.versionId);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workflow.version_restored", targetType: "workflow", targetId: params.id, meta: { versionId: params.versionId }, ip });
  return { workflow: wf };
});
