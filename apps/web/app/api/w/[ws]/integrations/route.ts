import { prisma } from "@ominiflow/database";
import { getRegistry } from "@ominiflow/nodes";
import { workspaceRoute } from "@/lib/server/api";
import { INTEGRATIONS } from "@/lib/integrations";

/** Integration directory: catalog entries + this workspace's connection status. */
export const GET = workspaceRoute({}, async ({ workspace }) => {
  const reg = getRegistry();
  const creds = await prisma.credential.groupBy({ by: ["type"], where: { workspaceId: workspace.id, deletedAt: null }, _count: true });
  const byType = new Map(creds.map((c) => [c.type, c._count]));
  return {
    integrations: INTEGRATIONS.map((i) => ({
      ...i,
      nodes: i.nodeTypes.map((t) => reg.get(t)).filter(Boolean).map((d) => ({ type: d!.type, name: d!.name })),
      connections: i.credentialTypes.reduce((a, t) => a + (byType.get(t) ?? 0), 0),
    })),
  };
});
