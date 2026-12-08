import { prisma } from "@ominiflow/database";

export async function audit(entry: {
  workspaceId?: string | null;
  userId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string | null;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        workspaceId: entry.workspaceId ?? null,
        userId: entry.userId ?? null,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        meta: entry.meta as object | undefined,
        ip: entry.ip ?? null,
      },
    });
  } catch {
    // audit logging must never break the request
  }
}
