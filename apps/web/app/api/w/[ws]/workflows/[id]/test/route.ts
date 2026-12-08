import { z } from "zod";
import { AppError, createExecution } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { buildGraph, validateWorkflow, type WorkflowDefinition } from "@ominiflow/workflow-engine";
import { prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow } from "@/lib/server/services/workflows";

/** Keep only `target` and everything upstream of it ("Test step"). */
function upstreamOf(def: WorkflowDefinition, target: string): WorkflowDefinition {
  const g = buildGraph(def);
  const keep = new Set<string>([target]);
  const stack = [target];
  while (stack.length) {
    for (const e of g.incoming.get(stack.pop()!) ?? []) {
      if (!keep.has(e.source)) {
        keep.add(e.source);
        stack.push(e.source);
      }
    }
  }
  return { ...def, nodes: def.nodes.filter((n) => keep.has(n.id)), edges: def.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
}

/** Run the current (saved or posted) draft as a test execution on the worker. */
export const POST = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR", limit: { key: "wf-test", limit: 60, windowSec: 60 } }, async ({ workspace, params, body }) => {
  const input = await body(z.object({ definition: z.unknown().optional(), untilNodeId: z.string().optional(), startNodeId: z.string().optional(), payload: z.record(z.unknown()).optional() }));
  const wf = await getWorkflow(workspace.id, params.id);
  const reg = getRegistry();
  const known = new Set((await prisma.credential.findMany({ where: { workspaceId: workspace.id, deletedAt: null }, select: { id: true } })).map((c) => c.id));
  const v = validateWorkflow(input.definition ?? wf.draft, reg, { knownCredentialIds: known });
  if (!v.definition || !v.ok) throw new AppError("Fix the workflow errors before testing", 400, "validation", v.issues);
  for (const id of v.definition.nodes.flatMap((n) => Object.values(n.credentials ?? {}))) {
    if (!known.has(id)) throw new AppError("A node references a credential from outside this workspace", 400, "invalid_credential");
  }
  let def = v.definition;
  if (input.untilNodeId) def = upstreamOf(def, input.untilNodeId);
  const triggers = def.nodes.filter((n) => !n.disabled && reg.get(n.type, n.typeVersion)?.trigger);
  const start = input.startNodeId ? triggers.find((t) => t.id === input.startNodeId) : triggers.find((t) => t.type === "trigger.manual") ?? triggers[0];
  if (!start) throw new AppError("Add a trigger node to test this workflow", 400, "no_trigger");
  const payload = input.payload ?? {};
  const exe = await createExecution({
    workspaceId: workspace.id,
    workflowId: wf.id,
    draftDefinition: { ...def, name: wf.name },
    isTest: true,
    triggerType: "MANUAL",
    startNodeId: start.id,
    triggerPayload: payload,
    triggerItems: [{ json: payload }],
  });
  return { executionId: exe.id };
});
