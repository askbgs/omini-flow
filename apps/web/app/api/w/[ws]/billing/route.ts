import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { audit, billingProvider, getPlan, usageThisMonth } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async ({ workspace }) => {
  const [plan, usage, plans, workflows, members] = await Promise.all([
    getPlan(workspace.id),
    usageThisMonth(workspace.id),
    prisma.plan.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.workflow.count({ where: { workspaceId: workspace.id, deletedAt: null } }),
    prisma.workspaceMember.count({ where: { workspaceId: workspace.id } }),
  ]);
  return { current: { ...plan, provider: billingProvider().id }, usage: { ...usage, workflows, members }, plans };
});

export const POST = workspaceRoute({ role: "OWNER" }, async ({ workspace, body, user, ip }) => {
  const { planId } = await body(z.object({ planId: z.string() }));
  const r = await billingProvider().changePlan(workspace.id, planId);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "billing.plan_changed", meta: { planId }, ip });
  return r;
});
