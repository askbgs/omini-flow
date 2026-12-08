import "server-only";
import { prisma } from "@ominiflow/database";
import { startTrial } from "@ominiflow/core";

export function slugify(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
  return `${base}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Create a workspace owned by the user, on a 14-day Pro trial. */
export async function createWorkspace(userId: string, name: string, timezone = "Asia/Colombo") {
  const ws = await prisma.workspace.create({
    data: { name, slug: slugify(name), timezone, members: { create: { userId, role: "OWNER" } } },
  });
  await startTrial(ws.id);
  await prisma.user.update({ where: { id: userId }, data: { lastWorkspaceId: ws.id } });
  return ws;
}

export async function listWorkspaces(userId: string) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId, workspace: { deletedAt: null } },
    include: { workspace: { select: { id: true, name: true, slug: true, timezone: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ ...r.workspace, role: r.role }));
}
