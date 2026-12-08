import { z } from "zod";
import { AppError, audit } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { validateWorkflow } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { createWorkflow } from "@/lib/server/services/workflows";

/** Import workflow JSON (OminiFlow export format or a bare definition). */
export const POST = workspaceRoute({ role: "EDITOR" }, async ({ workspace, user, body, ip }) => {
  const input = await body(z.object({ name: z.string().max(200).optional(), data: z.unknown(), dryRun: z.boolean().optional() }));
  const raw = input.data as any;
  const definition = raw?.definition ?? raw;
  const v = validateWorkflow(definition, getRegistry());
  const report = {
    issues: v.issues,
    unknownNodeTypes: v.unknownNodeTypes,
    incompatibleVersions: v.issues.filter((i) => i.code === "incompatible_version").map((i) => i.message),
    missingCredentials: v.missingCredentials,
  };
  if (!v.definition) throw new AppError("The file is not a valid workflow definition", 400, "validation", report);
  if (v.unknownNodeTypes.length || report.incompatibleVersions.length) throw new AppError("The workflow uses nodes that are not available here", 400, "unsupported_nodes", report);
  if (input.dryRun) return { ok: true, report };
  const name = input.name || raw?.name || v.definition.name || "Imported workflow";
  const wf = await createWorkflow(workspace.id, user.id, { name, description: raw?.description, definition: v.definition });
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workflow.imported", targetType: "workflow", targetId: wf.id, ip });
  return { workflow: wf, report };
});
