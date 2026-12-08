import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, audit } from "@ominiflow/core";
import { publicRoute } from "@/lib/server/api";
import { createSession, verifyPassword } from "@/lib/server/auth";

const schema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });
// Constant-time-ish path for unknown users (bcrypt of a dummy hash)
const DUMMY = "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.8b5nGJ3b3nK7Y9yKtTqVJ8E6Y0aS";

export const POST = publicRoute({ limit: { key: "login", limit: 20, windowSec: 900 } }, async ({ body, ip, req }) => {
  const { email, password } = await body(schema);
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY);
  if (!user || !ok || user.deletedAt) {
    await audit({ userId: user?.id, action: "auth.login_failed", meta: { email }, ip });
    throw new AppError("Invalid email or password", 401, "invalid_credentials");
  }
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") });
  await audit({ workspaceId: user.lastWorkspaceId, userId: user.id, action: "auth.login", ip });
  return { ok: true };
});
