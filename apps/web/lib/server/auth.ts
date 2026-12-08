import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { prisma, type User, type WorkspaceRole } from "@ominiflow/database";

export const SESSION_COOKIE = "omni_session";
const SESSION_DAYS = 30;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars)");
  return s;
}

/** Tokens are stored as HMAC(AUTH_SECRET, token): a database leak does not reveal usable tokens. */
export const hashToken = (token: string) => createHmac("sha256", secret()).update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export async function createSession(userId: string, meta: { ip?: string | null; userAgent?: string | null }) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null } });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

export async function destroyAllSessions(userId: string) {
  await prisma.session.deleteMany({ where: { userId } });
}

export type SessionUser = Pick<User, "id" | "email" | "name" | "emailVerifiedAt" | "lastWorkspaceId" | "avatarUrl">;

export async function getSessionUser(): Promise<{ user: SessionUser; sessionId: string } | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { id: true, email: true, name: true, emailVerifiedAt: true, lastWorkspaceId: true, avatarUrl: true, deletedAt: true } } },
  });
  if (!session || session.expiresAt < new Date() || session.user.deletedAt) return null;
  if (Date.now() - session.lastSeenAt.getTime() > 3_600_000) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) } });
  }
  const { deletedAt: _d, ...user } = session.user;
  return { user, sessionId: session.id };
}

export const ROLE_RANK: Record<WorkspaceRole, number> = { VIEWER: 0, EDITOR: 1, ADMIN: 2, OWNER: 3 };
export const roleAtLeast = (role: WorkspaceRole, min: WorkspaceRole) => ROLE_RANK[role] >= ROLE_RANK[min];

export async function membership(userId: string, workspaceId: string) {
  return prisma.workspaceMember.findFirst({
    where: { userId, workspaceId, workspace: { deletedAt: null } },
    include: { workspace: true },
  });
}

/** One-time tokens for email verification / password reset (stored hashed). */
export async function issueVerificationToken(userId: string, type: "EMAIL_VERIFICATION" | "PASSWORD_RESET", ttlMinutes: number) {
  const token = newToken();
  await prisma.verificationToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.verificationToken.create({ data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMinutes * 60_000) } });
  return token;
}

export async function consumeVerificationToken(token: string, type: "EMAIL_VERIFICATION" | "PASSWORD_RESET") {
  const row = await prisma.verificationToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.type !== type || row.usedAt || row.expiresAt < new Date()) return null;
  await prisma.verificationToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return row;
}

/** Signed token for resuming a waiting execution via its public resume URL. */
export const resumeToken = (executionId: string) => createHmac("sha256", secret()).update(`resume:${executionId}`).digest("base64url");
