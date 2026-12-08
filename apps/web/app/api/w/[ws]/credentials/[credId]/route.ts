import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, audit, notFound, updateCredential } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

type P = { ws: string; credId: string };

/** Update or rotate. Empty secret fields keep their stored values. */
export const PATCH = workspaceRoute<P>({ role: "EDITOR" }, async ({ workspace, params, body, user, ip }) => {
  const input = await body(z.object({ name: z.string().trim().min(1).max(100).optional(), data: z.record(z.unknown()).optional() }));
  const credential = await updateCredential(workspace.id, params.credId, input);
  await audit({ workspaceId: workspace.id, userId: user.id, action: input.data ? "credential.rotated" : "credential.renamed", targetType: "credential", targetId: params.credId, ip });
  return { credential };
});

export const DELETE = workspaceRoute<P>({ role: "EDITOR" }, async ({ workspace, params, user, ip, req }) => {
  const cred = await prisma.credential.findFirst({ where: { id: params.credId, workspaceId: workspace.id, deletedAt: null } });
  if (!cred) throw notFound("Credential");
  const inUse = await prisma.workflowNodeMetadata.count({ where: { credentialId: cred.id, workflow: { deletedAt: null } } });
  if (inUse && req.nextUrl.searchParams.get("force") !== "true") throw new AppError(`This credential is used by ${inUse} node(s). Remove it from those workflows first.`, 409, "in_use");
  // Crypto-shred: drop the ciphertext as well as soft-deleting the row
  await prisma.credential.update({ where: { id: cred.id }, data: { deletedAt: new Date(), encryptedData: "" } });
  await audit({ workspaceId: workspace.id, userId: user.id, action: "credential.deleted", targetType: "credential", targetId: cred.id, ip });
  return { ok: true };
});
