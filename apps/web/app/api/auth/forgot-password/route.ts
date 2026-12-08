import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { publicRoute } from "@/lib/server/api";
import { issueVerificationToken } from "@/lib/server/auth";
import { emails, sendMail } from "@/lib/server/mail";

export const POST = publicRoute({ limit: { key: "forgot", limit: 5, windowSec: 900 } }, async ({ body }) => {
  const { email } = await body(z.object({ email: z.string().trim().toLowerCase().email() }));
  const user = await prisma.user.findUnique({ where: { email } });
  if (user && !user.deletedAt) {
    const token = await issueVerificationToken(user.id, "PASSWORD_RESET", 60);
    const m = emails.reset(user.name, token);
    await sendMail(user.email, m.subject, m.text);
  }
  // Same response whether or not the account exists (no user enumeration)
  return { ok: true, message: "If an account exists for that email, a reset link has been sent." };
});
