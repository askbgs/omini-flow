import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, audit } from "@ominiflow/core";
import { publicRoute } from "@/lib/server/api";
import { createSession, hashPassword, issueVerificationToken } from "@/lib/server/auth";
import { emails, sendMail } from "@/lib/server/mail";
import { createWorkspace } from "@/lib/server/services/workspaces";
import { passwordSchema } from "@/lib/server/validation";


const schema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: passwordSchema,
  workspaceName: z.string().trim().min(1).max(100).optional(),
});

export const POST = publicRoute({ limit: { key: "register", limit: 10, windowSec: 3600 } }, async ({ body, ip, req }) => {
  const input = await body(schema);
  const exists = await prisma.user.findUnique({ where: { email: input.email } });
  if (exists) throw new AppError("An account with this email already exists", 409, "email_taken");
  const user = await prisma.user.create({ data: { email: input.email, name: input.name, passwordHash: await hashPassword(input.password) } });
  const ws = await createWorkspace(user.id, input.workspaceName || `${input.name.split(" ")[0]}'s workspace`);
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") });
  const token = await issueVerificationToken(user.id, "EMAIL_VERIFICATION", 24 * 60);
  const m = emails.verify(user.name, token);
  await sendMail(user.email, m.subject, m.text);
  await audit({ workspaceId: ws.id, userId: user.id, action: "user.registered", ip });
  return { user: { id: user.id, email: user.email, name: user.name }, workspaceId: ws.id };
});
