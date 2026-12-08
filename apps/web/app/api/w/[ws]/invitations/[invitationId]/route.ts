import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const DELETE = workspaceRoute<{ ws: string; invitationId: string }>({ role: "ADMIN" }, async ({ workspace, params }) => {
  const r = await prisma.invitation.updateMany({ where: { id: params.invitationId, workspaceId: workspace.id, acceptedAt: null }, data: { revokedAt: new Date() } });
  if (!r.count) throw notFound("Invitation");
  return { ok: true };
});
