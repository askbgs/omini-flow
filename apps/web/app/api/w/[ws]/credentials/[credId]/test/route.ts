import { testCredential } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const POST = workspaceRoute<{ ws: string; credId: string }>({ role: "EDITOR", limit: { key: "cred-test", limit: 30, windowSec: 300 } }, async ({ workspace, params }) => ({
  test: await testCredential(workspace.id, params.credId),
}));
