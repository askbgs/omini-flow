import "server-only";
import { redirect } from "next/navigation";
import { getPlan } from "@ominiflow/core";
import { getSessionUser } from "./auth";
import { listWorkspaces } from "./services/workspaces";

/** Server-side equivalent of GET /api/me, used to hydrate the client session. */
export async function requireMe(next = "/dashboard") {
  const s = await getSessionUser();
  if (!s) redirect(`/login?next=${encodeURIComponent(next)}`);
  const workspaces = await listWorkspaces(s.user.id);
  const current = workspaces.find((w) => w.id === s.user.lastWorkspaceId) ?? workspaces[0] ?? null;
  if (!current) redirect("/onboarding");
  const plan = await getPlan(current.id);
  return JSON.parse(
    JSON.stringify({
      user: s.user,
      workspaces,
      currentWorkspace: current,
      plan: { id: plan.plan.id, name: plan.plan.name, status: plan.status, periodEnd: plan.periodEnd, features: plan.plan.features },
    }),
  );
}
