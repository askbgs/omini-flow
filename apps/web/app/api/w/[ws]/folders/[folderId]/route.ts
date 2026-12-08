import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

type P = { ws: string; folderId: string };
export const PATCH = workspaceRoute<P>({ role: "EDITOR" }, async ({ workspace, params, body }) => {
  const { name } = await body(z.object({ name: z.string().trim().min(1).max(80) }));
  const r = await prisma.workflowFolder.updateMany({ where: { id: params.folderId, workspaceId: workspace.id }, data: { name } });
  if (!r.count) throw notFound("Folder");
  return { ok: true };
});
export const DELETE = workspaceRoute<P>({ role: "EDITOR" }, async ({ workspace, params }) => {
  const f = await prisma.workflowFolder.findFirst({ where: { id: params.folderId, workspaceId: workspace.id } });
  if (!f) throw notFound("Folder");
  await prisma.workflow.updateMany({ where: { folderId: f.id }, data: { folderId: null } });
  await prisma.workflowFolder.delete({ where: { id: f.id } });
  return { ok: true };
});
