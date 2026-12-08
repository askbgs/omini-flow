import { prisma } from "@ominiflow/database";
import { TEMPLATES } from "./templates";

export const PLANS = [
  { id: "free", name: "Free", priceMonthlyCents: 0, maxWorkflows: 5, maxExecutionsMonth: 500, maxAiTokensMonth: 0, maxMembers: 1, features: ["manual", "webhook", "form"], sortOrder: 0 },
  { id: "starter", name: "Starter", priceMonthlyCents: 1900, maxWorkflows: 25, maxExecutionsMonth: 5_000, maxAiTokensMonth: 0, maxMembers: 3, features: ["manual", "webhook", "form", "schedule", "polling", "email", "history30"], sortOrder: 1 },
  { id: "pro", name: "Pro", priceMonthlyCents: 4900, maxWorkflows: 100, maxExecutionsMonth: 50_000, maxAiTokensMonth: 2_000_000, maxMembers: 5, features: ["manual", "webhook", "form", "schedule", "polling", "email", "ai", "advancedMonitoring", "history90"], sortOrder: 2 },
  { id: "business", name: "Business", priceMonthlyCents: 19900, maxWorkflows: 500, maxExecutionsMonth: 250_000, maxAiTokensMonth: 10_000_000, maxMembers: 25, features: ["manual", "webhook", "form", "schedule", "polling", "email", "ai", "advancedMonitoring", "team", "sharedCredentials", "auditLogs", "advancedPermissions", "history365"], sortOrder: 3 },
  { id: "enterprise", name: "Enterprise", priceMonthlyCents: 0, maxWorkflows: 100_000, maxExecutionsMonth: 10_000_000, maxAiTokensMonth: 500_000_000, maxMembers: 10_000, features: ["manual", "webhook", "form", "schedule", "polling", "email", "ai", "advancedMonitoring", "team", "sharedCredentials", "auditLogs", "advancedPermissions", "dedicatedWorkers", "selfHosted", "customIntegrations", "history365"], sortOrder: 4 },
];

export async function seed() {
  for (const p of PLANS) {
    await prisma.plan.upsert({ where: { id: p.id }, update: p, create: p });
  }
  for (const t of TEMPLATES) {
    const existing = await prisma.workflowTemplate.findFirst({ where: { workspaceId: null, slug: t.slug } });
    const data = { name: t.name, description: t.description, category: t.category, definition: t.definition as object };
    if (existing) await prisma.workflowTemplate.update({ where: { id: existing.id }, data });
    else await prisma.workflowTemplate.create({ data: { ...data, slug: t.slug } });
  }
  console.log(`Seeded ${PLANS.length} plans and ${TEMPLATES.length} templates`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
