import { NextResponse } from "next/server";
import { sanitizeForExport, workflowDefinitionSchema } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow } from "@/lib/server/services/workflows";

/** Export as JSON. Credential ids are replaced with placeholders — secrets are never exported. */
export const GET = workspaceRoute<{ ws: string; id: string }>({}, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const def = sanitizeForExport(workflowDefinitionSchema.parse(wf.draft));
  const payload = { format: "ominiflow.workflow", version: 1, name: wf.name, description: wf.description, exportedAt: new Date().toISOString(), definition: def };
  const filename = `${wf.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "workflow"}.json`;
  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="${filename}"` },
  });
});
