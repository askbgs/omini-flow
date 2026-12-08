import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { audit, createCredential, testCredentialData } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

/** Lists credentials WITHOUT secret material — only masked previews ever leave the server. */
export const GET = workspaceRoute({}, async ({ workspace }) => {
  const credentials = await prisma.credential.findMany({
    where: { workspaceId: workspace.id, deletedAt: null },
    select: { id: true, name: true, type: true, maskedPreview: true, createdAt: true, updatedAt: true, rotatedAt: true, lastUsedAt: true },
    orderBy: { createdAt: "desc" },
  });
  const usage = await prisma.workflowNodeMetadata.groupBy({ by: ["credentialId"], where: { workspaceId: workspace.id, credentialId: { not: null } }, _count: true });
  const used = new Map(usage.map((u) => [u.credentialId, u._count]));
  return { credentials: credentials.map((c) => ({ ...c, usedByNodes: used.get(c.id) ?? 0 })) };
});

const createSchema = z.object({ name: z.string().trim().min(1).max(100), type: z.string().min(1), data: z.record(z.unknown()), test: z.boolean().optional() });

export const POST = workspaceRoute({ role: "EDITOR", limit: { key: "cred-create", limit: 60, windowSec: 3600 } }, async ({ workspace, user, body, ip }) => {
  const input = await body(createSchema);
  const test = input.test ? await testCredentialData(input.type, input.data) : null;
  if (test && !test.ok) return { saved: false, test };
  const credential = await createCredential(workspace.id, user.id, input);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "credential.created", targetType: "credential", targetId: credential.id, meta: { type: input.type }, ip });
  return { saved: true, credential, test };
});
