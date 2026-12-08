import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, assertMemberQuota, audit, forbidden } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { hashToken, newToken } from "@/lib/server/auth";
import { appUrl, emails, sendMail } from "@/lib/server/mail";

export const GET = workspaceRoute({ role: "ADMIN" }, async ({ workspace }) => {
  const invitations = await prisma.invitation.findMany({
    where: { workspaceId: workspace.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  return { invitations };
});

export const POST = workspaceRoute({ role: "ADMIN", limit: { key: "invite", limit: 30, windowSec: 3600 } }, async ({ workspace, body, user, member, ip }) => {
  const input = await body(z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).default("EDITOR") }));
  if (input.role === "ADMIN" && member.role !== "OWNER" && member.role !== "ADMIN") throw forbidden();
  const existing = await prisma.workspaceMember.findFirst({ where: { workspaceId: workspace.id, user: { email: input.email } } });
  if (existing) throw new AppError("This person is already a member", 409, "already_member");
  await assertMemberQuota(workspace.id);
  await prisma.invitation.updateMany({ where: { workspaceId: workspace.id, email: input.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const token = newToken();
  const inv = await prisma.invitation.create({
    data: { workspaceId: workspace.id, email: input.email, role: input.role, tokenHash: hashToken(token), invitedById: user.id, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
  });
  const m = emails.invite(workspace.name, user.name, token);
  const sent = await sendMail(input.email, m.subject, m.text);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "member.invited", meta: { email: input.email, role: input.role }, ip });
  // The link is returned so admins can share it directly when SMTP isn't configured
  return { invitation: { id: inv.id, email: inv.email, role: inv.role, expiresAt: inv.expiresAt }, inviteUrl: `${appUrl()}/invite/${token}`, emailDelivered: sent.delivered };
});
