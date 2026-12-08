import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workflowDefinitionSchema, type WorkflowDefinition } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow } from "@/lib/server/services/workflows";

function diff(a: WorkflowDefinition, b: WorkflowDefinition) {
  const am = new Map(a.nodes.map((n) => [n.id, n]));
  const bm = new Map(b.nodes.map((n) => [n.id, n]));
  const added = b.nodes.filter((n) => !am.has(n.id)).map((n) => n.name);
  const removed = a.nodes.filter((n) => !bm.has(n.id)).map((n) => n.name);
  const changed = b.nodes
    .filter((n) => am.has(n.id))
    .filter((n) => {
      const o = am.get(n.id)!;
      return JSON.stringify([o.config, o.credentials, o.disabled, o.settings, o.name]) !== JSON.stringify([n.config, n.credentials, n.disabled, n.settings, n.name]);
    })
    .map((n) => n.name);
  const key = (e: { source: string; target: string; sourceHandle?: string; targetHandle?: string }) => `${e.source}:${e.sourceHandle}>${e.target}:${e.targetHandle}`;
  const ae = new Set(a.edges.map(key));
  const be = new Set(b.edges.map(key));
  return { added, removed, changed, connectionsAdded: [...be].filter((k) => !ae.has(k)).length, connectionsRemoved: [...ae].filter((k) => !be.has(k)).length };
}

/** Version detail + comparison against the current draft (or ?compareTo=<versionId>). */
export const GET = workspaceRoute<{ ws: string; id: string; versionId: string }>({}, async ({ workspace, params, req }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const ver = await prisma.workflowVersion.findFirst({ where: { id: params.versionId, workflowId: wf.id, workspaceId: workspace.id } });
  if (!ver) throw notFound("Version");
  const compareTo = req.nextUrl.searchParams.get("compareTo");
  let other: unknown = wf.draft;
  if (compareTo) {
    const o = await prisma.workflowVersion.findFirst({ where: { id: compareTo, workflowId: wf.id } });
    if (!o) throw notFound("Version");
    other = o.definition;
  }
  const a = workflowDefinitionSchema.parse(ver.definition);
  const b = workflowDefinitionSchema.parse(other);
  return { version: ver, comparison: diff(a, b) };
});
