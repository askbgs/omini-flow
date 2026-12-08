import { prisma } from "@ominiflow/database";
import { AppError, audit, notFound } from "@ominiflow/core";
import { channels, publish, requestCancel } from "@ominiflow/queue";
import { workspaceRoute } from "@/lib/server/api";

export const POST = workspaceRoute<{ ws: string; execId: string }>({ role: "EDITOR" }, async ({ workspace, params, user, ip }) => {
  const exe = await prisma.execution.findFirst({ where: { id: params.execId, workspaceId: workspace.id } });
  if (!exe) throw notFound("Execution");
  if (["SUCCESS", "FAILED", "CANCELLED"].includes(exe.status)) throw new AppError("Execution already finished", 409, "finished");
  await requestCancel(exe.id);
  // Queued / waiting executions are cancelled immediately; running ones stop after the current node.
  if (exe.status === "QUEUED" || exe.status === "WAITING") {
    await prisma.execution.update({ where: { id: exe.id }, data: { status: "CANCELLED", finishedAt: new Date(), cancelRequestedAt: new Date(), waitUntil: null, error: { message: "Cancelled by user" } } });
    await publish(channels.execution(exe.id), { type: "execution.finished", executionId: exe.id, status: "CANCELLED" });
  } else {
    await prisma.execution.update({ where: { id: exe.id }, data: { cancelRequestedAt: new Date() } });
  }
  await audit({ workspaceId: workspace.id, userId: user.id, action: "execution.cancelled", targetType: "execution", targetId: exe.id, ip });
  return { ok: true };
});
