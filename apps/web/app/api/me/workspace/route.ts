import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { userRoute } from "@/lib/server/api";
import { membership } from "@/lib/server/auth";

/** Switch the current workspace (membership is verified). */
export const POST = userRoute({}, async ({ user, body }) => {
  const { workspaceId } = await body(z.object({ workspaceId: z.string().uuid() }));
  if (!(await membership(user.id, workspaceId))) throw notFound("Workspace");
  await prisma.user.update({ where: { id: user.id }, data: { lastWorkspaceId: workspaceId } });
  return { ok: true };
});
