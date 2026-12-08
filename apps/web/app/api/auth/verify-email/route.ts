import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError } from "@ominiflow/core";
import { publicRoute } from "@/lib/server/api";
import { consumeVerificationToken } from "@/lib/server/auth";

export const POST = publicRoute({ limit: { key: "verify", limit: 20, windowSec: 900 } }, async ({ body }) => {
  const { token } = await body(z.object({ token: z.string().min(10) }));
  const row = await consumeVerificationToken(token, "EMAIL_VERIFICATION");
  if (!row) throw new AppError("This verification link is invalid or has expired", 400, "invalid_token");
  await prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
  return { ok: true };
});
