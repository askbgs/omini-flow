import { z } from "zod";
import { audit } from "@ominiflow/core";
import { userRoute } from "@/lib/server/api";
import { createWorkspace, listWorkspaces } from "@/lib/server/services/workspaces";

export const GET = userRoute({}, async ({ user }) => ({ workspaces: await listWorkspaces(user.id) }));

export const POST = userRoute({ limit: { key: "ws-create", limit: 10, windowSec: 3600 } }, async ({ user, body, ip }) => {
  const input = await body(z.object({ name: z.string().trim().min(1).max(100), timezone: z.string().default("Asia/Colombo") }));
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timezone });
  } catch {
    input.timezone = "Asia/Colombo";
  }
  const ws = await createWorkspace(user.id, input.name, input.timezone);
  await audit({ workspaceId: ws.id, userId: user.id, action: "workspace.created", ip });
  return { workspace: ws };
});
