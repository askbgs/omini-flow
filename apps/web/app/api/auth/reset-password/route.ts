import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, audit } from "@ominiflow/core";
import { publicRoute } from "@/lib/server/api";
import { consumeVerificationToken, destroyAllSessions, hashPassword } from "@/lib/server/auth";
import { passwordSchema } from "@/lib/server/validation";

export const POST = publicRoute({ limit: { key: "reset", limit: 10, windowSec: 900 } }, async ({ body, ip }) => {
  const { token, password } = await body(z.object({ token: z.string().min(10), password: passwordSchema }));
  const row = await consumeVerificationToken(token, "PASSWORD_RESET");
  if (!row) throw new AppError("This reset link is invalid or has expired", 400, "invalid_token");
  await prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(password), emailVerifiedAt: new Date() } });
  await destroyAllSessions(row.userId);
  await audit({ userId: row.userId, action: "auth.password_reset", ip });
  return { ok: true };
});
