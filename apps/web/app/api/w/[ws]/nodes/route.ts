import { getRegistry } from "@ominiflow/nodes";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async () => {
  const r = getRegistry();
  return { nodes: r.catalog(), credentialTypes: r.credentialCatalog() };
});
