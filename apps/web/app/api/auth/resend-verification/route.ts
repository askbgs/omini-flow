import { userRoute } from "@/lib/server/api";
import { issueVerificationToken } from "@/lib/server/auth";
import { emails, sendMail } from "@/lib/server/mail";

export const POST = userRoute({ limit: { key: "resend-verify", limit: 3, windowSec: 900 } }, async ({ user }) => {
  if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
  const token = await issueVerificationToken(user.id, "EMAIL_VERIFICATION", 24 * 60);
  const m = emails.verify(user.name, token);
  await sendMail(user.email, m.subject, m.text);
  return { ok: true };
});
