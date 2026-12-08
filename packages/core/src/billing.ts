import { prisma, monthStart, type Plan } from "@ominiflow/database";
import { AppError, quotaExceeded } from "./errors";

export const TRIAL_PLAN = "pro";
export const TRIAL_DAYS = 14;

/**
 * Billing provider abstraction. "manual" applies plan changes immediately (self-hosted,
 * development, invoiced customers). A Stripe provider implements the same interface:
 * createCheckout() returns a hosted checkout URL and webhooks call applyPlanChange().
 */
export interface BillingProvider {
  id: string;
  changePlan(workspaceId: string, planId: string): Promise<{ redirectUrl?: string }>;
}

export const manualBillingProvider: BillingProvider = {
  id: "manual",
  async changePlan(workspaceId, planId) {
    await applyPlanChange(workspaceId, planId, "manual");
    return {};
  },
};

export function billingProvider(): BillingProvider {
  // Add: if (process.env.STRIPE_SECRET_KEY) return stripeBillingProvider;
  return manualBillingProvider;
}

export async function applyPlanChange(workspaceId: string, planId: string, provider: string, providerRef?: string) {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) throw new AppError("Unknown plan", 400);
  const now = new Date();
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + 1);
  await prisma.subscription.upsert({
    where: { workspaceId },
    update: { planId, status: "ACTIVE", provider, providerRef, currentPeriodStart: now, currentPeriodEnd: end },
    create: { workspaceId, planId, status: "ACTIVE", provider, providerRef, currentPeriodStart: now, currentPeriodEnd: end },
  });
}

export async function startTrial(workspaceId: string) {
  const end = new Date(Date.now() + TRIAL_DAYS * 86_400_000);
  await prisma.subscription.create({ data: { workspaceId, planId: TRIAL_PLAN, status: "TRIALING", currentPeriodEnd: end } });
}

/** Effective plan: expired trials / cancelled subscriptions fall back to Free. */
export async function getPlan(workspaceId: string): Promise<{ plan: Plan; status: string; periodEnd: Date | null; trialExpired: boolean }> {
  const sub = await prisma.subscription.findUnique({ where: { workspaceId }, include: { plan: true } });
  const free = async () => (await prisma.plan.findUnique({ where: { id: "free" } }))!;
  if (!sub) return { plan: await free(), status: "NONE", periodEnd: null, trialExpired: false };
  if (sub.status === "TRIALING" && sub.currentPeriodEnd < new Date()) return { plan: await free(), status: "TRIAL_EXPIRED", periodEnd: sub.currentPeriodEnd, trialExpired: true };
  if (sub.status === "CANCELLED") return { plan: await free(), status: "CANCELLED", periodEnd: sub.currentPeriodEnd, trialExpired: false };
  return { plan: sub.plan, status: sub.status, periodEnd: sub.currentPeriodEnd, trialExpired: false };
}

export async function hasFeature(workspaceId: string, feature: string) {
  return (await getPlan(workspaceId)).plan.features.includes(feature);
}

export async function assertFeature(workspaceId: string, feature: string, label = feature) {
  if (!(await hasFeature(workspaceId, feature))) {
    throw new AppError(`${label} is not included in your current plan. Upgrade to use it.`, 402, "plan_feature");
  }
}

export async function usageThisMonth(workspaceId: string) {
  const since = monthStart();
  const rows = await prisma.usageRecord.groupBy({
    by: ["kind"],
    where: { workspaceId, createdAt: { gte: since } },
    _sum: { quantity: true },
  });
  const get = (k: string) => rows.find((r) => r.kind === k)?._sum.quantity ?? 0;
  return { executions: get("EXECUTION"), aiTokens: get("AI_TOKENS"), since };
}

export async function assertExecutionQuota(workspaceId: string) {
  const [{ plan }, usage] = await Promise.all([getPlan(workspaceId), usageThisMonth(workspaceId)]);
  if (usage.executions >= plan.maxExecutionsMonth) {
    throw quotaExceeded(`Monthly execution limit reached (${plan.maxExecutionsMonth} on the ${plan.name} plan)`);
  }
}

export async function assertAiQuota(workspaceId: string) {
  const [{ plan }, usage] = await Promise.all([getPlan(workspaceId), usageThisMonth(workspaceId)]);
  if (!plan.features.includes("ai")) throw new AppError(`AI features are not included in the ${plan.name} plan`, 402, "plan_feature");
  if (usage.aiTokens >= plan.maxAiTokensMonth) throw quotaExceeded(`Monthly AI token limit reached (${plan.maxAiTokensMonth.toLocaleString()})`);
}

export async function assertWorkflowQuota(workspaceId: string) {
  const { plan } = await getPlan(workspaceId);
  const count = await prisma.workflow.count({ where: { workspaceId, deletedAt: null } });
  if (count >= plan.maxWorkflows) throw quotaExceeded(`Workflow limit reached (${plan.maxWorkflows} on the ${plan.name} plan)`);
}

export async function assertMemberQuota(workspaceId: string) {
  const { plan } = await getPlan(workspaceId);
  const [members, invites] = await Promise.all([
    prisma.workspaceMember.count({ where: { workspaceId } }),
    prisma.invitation.count({ where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }),
  ]);
  if (members + invites >= plan.maxMembers) throw quotaExceeded(`Member limit reached (${plan.maxMembers} on the ${plan.name} plan)`);
}

export async function recordUsage(workspaceId: string, kind: "EXECUTION" | "AI_TOKENS", quantity: number, executionId?: string, meta?: object) {
  if (quantity <= 0) return;
  await prisma.usageRecord.create({ data: { workspaceId, kind, quantity, executionId, meta } });
}
