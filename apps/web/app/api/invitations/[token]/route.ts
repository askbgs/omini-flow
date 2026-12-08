import { prisma } from "@ominiflow/database";
import { AppError, audit } from "@ominiflow/core";
import { publicRoute } from "@/lib/server/api";
import { hashToken } from "@/lib/server/auth";

async function load(token: string) {
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(token) }, include: { workspace: { select: { id: true, name: true } }, invitedBy: { select: { name: true } } } });
  if (!inv || inv.revokedAt || inv.acceptedAt || inv.expiresAt < new Date()) throw new AppError("This invitation is invalid or has expired", 404, "invalid_invitation");
  return inv;
}

export const GET = publicRoute<{ token: string }>({ limit: { key: "inv-view", limit: 30, windowSec: 900 } }, async ({ params }) => {
  const inv = await load(params.token);
  return { workspace: inv.workspace.name, role: inv.role, email: inv.email, invitedBy: inv.invitedBy.name };
});

export const POST = publicRoute<{ token: string }>({ limit: { key: "inv-accept", limit: 10, windowSec: 900 } }, async ({ params, user, ip }) => {
  if (!user) throw new AppError("Sign in or create an account to accept the invitation", 401, "unauthenticated");
  const inv = await load(params.token);
  if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new AppError(`This invitation was sent to ${inv.email}. Sign in with that account to accept it.`, 403, "wrong_account");
  }
  await prisma.$transaction([
    prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: inv.workspaceId, userId: user.id } },
      update: {},
      create: { workspaceId: inv.workspaceId, userId: user.id, role: inv.role },
    }),
    prisma.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
    prisma.user.update({ where: { id: user.id }, data: { lastWorkspaceId: inv.workspaceId } }),
  ]);
  await audit({ workspaceId: inv.workspaceId, userId: user.id, action: "member.joined", meta: { role: inv.role }, ip });
  return { ok: true, workspaceId: inv.workspaceId };
});
