import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError } from "@ominiflow/core";
import { workflowDefinitionSchema } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { membership, roleAtLeast } from "@/lib/server/auth";
import { createWorkflow, getWorkflow, stripForeignCredentials } from "@/lib/server/services/workflows";

/** Duplicate within this workspace, or into another workspace where the user is an editor. */
export const POST = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR" }, async ({ workspace, params, user, body }) => {
  const { targetWorkspaceId, name } = await body(z.object({ targetWorkspaceId: z.string().uuid().optional(), name: z.string().max(200).optional() }));
  const wf = await getWorkflow(workspace.id, params.id);
  const target = targetWorkspaceId ?? workspace.id;
  if (target !== workspace.id) {
    const m = await membership(user.id, target);
    if (!m || !roleAtLeast(m.role, "EDITOR")) throw new AppError("You need editor access to the target workspace", 403, "forbidden");
  }
  let def = workflowDefinitionSchema.parse(wf.draft);
  if (target !== workspace.id) {
    const known = new Set((await prisma.credential.findMany({ where: { workspaceId: target, deletedAt: null }, select: { id: true } })).map((c) => c.id));
    def = stripForeignCredentials(def, known); // credentials never cross tenants
  }
  const copy = await createWorkflow(target, user.id, { name: name ?? `${wf.name} (copy)`, description: wf.description ?? undefined, definition: def });
  return { workflow: copy };
});
