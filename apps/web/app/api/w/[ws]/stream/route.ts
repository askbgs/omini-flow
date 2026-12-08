import { channels } from "@ominiflow/queue";
import { workspaceRoute } from "@/lib/server/api";
import { sseStream } from "@/lib/server/sse";

export const dynamic = "force-dynamic";

/** Workspace-wide live events (dashboard, execution list). */
export const GET = workspaceRoute({}, async ({ workspace, req }) => sseStream([channels.workspace(workspace.id)], req.signal));
