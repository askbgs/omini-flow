import { prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async ({ workspace }) => {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: workspace.id },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    orderBy: { createdAt: "asc" },
  });
  return { members: members.map((m) => ({ id: m.id, role: m.role, joinedAt: m.createdAt, user: m.user })) };
});
