import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, getPlan, audit } from "@ominiflow/core";
import { userRoute } from "@/lib/server/api";
import { hashPassword, verifyPassword } from "@/lib/server/auth";
import { listWorkspaces } from "@/lib/server/services/workspaces";
import { passwordSchema } from "@/lib/server/validation";

export const GET = userRoute({}, async ({ user }) => {
  const workspaces = await listWorkspaces(user.id);
  const current = workspaces.find((w) => w.id === user.lastWorkspaceId) ?? workspaces[0] ?? null;
  const plan = current ? await getPlan(current.id) : null;
  return {
    user,
    workspaces,
    currentWorkspace: current,
    plan: plan ? { id: plan.plan.id, name: plan.plan.name, status: plan.status, periodEnd: plan.periodEnd, features: plan.plan.features } : null,
  };
});

export const PATCH = userRoute({ limit: { key: "me-update", limit: 20, windowSec: 900 } }, async ({ user, body, ip }) => {
  const input = await body(
    z.object({
      name: z.string().trim().min(1).max(100).optional(),
      currentPassword: z.string().optional(),
      newPassword: passwordSchema.optional(),
    }),
  );
  const data: { name?: string; passwordHash?: string } = {};
  if (input.name) data.name = input.name;
  if (input.newPassword) {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!input.currentPassword || !(await verifyPassword(input.currentPassword, u.passwordHash))) {
      throw new AppError("Current password is incorrect", 400, "invalid_password");
    }
    data.passwordHash = await hashPassword(input.newPassword);
    await prisma.session.deleteMany({ where: { userId: user.id, NOT: { lastSeenAt: { gte: new Date(Date.now() - 1000) } } } });
    await audit({ userId: user.id, action: "auth.password_changed", ip });
  }
  const updated = await prisma.user.update({ where: { id: user.id }, data, select: { id: true, name: true, email: true } });
  return { user: updated };
});
