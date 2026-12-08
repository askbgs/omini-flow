import "server-only";
import { prisma, type Prisma } from "@ominiflow/database";
import { activateTriggers, AppError, assertDefinitionAllowed, assertWorkflowQuota, deactivateTriggers, notFound } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { emptyDefinition, validateWorkflow, workflowDefinitionSchema, type WorkflowDefinition } from "@ominiflow/workflow-engine";

export async function getWorkflow(workspaceId: string, id: string) {
  const wf = await prisma.workflow.findFirst({ where: { id, workspaceId, deletedAt: null }, include: { activeVersion: { select: { id: true, version: true, createdAt: true } } } });
  if (!wf) throw notFound("Workflow");
  return wf;
}

async function knownCredentialIds(workspaceId: string) {
  const rows = await prisma.credential.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** Credentials referenced by a definition must belong to the same workspace. */
async function assertCredentialsInWorkspace(workspaceId: string, def: WorkflowDefinition) {
  const ids = new Set(def.nodes.flatMap((n) => Object.values(n.credentials ?? {})));
  if (!ids.size) return;
  const known = await knownCredentialIds(workspaceId);
  for (const id of ids) if (!known.has(id)) throw new AppError("A node references a credential that does not exist in this workspace", 400, "invalid_credential");
}

export async function createWorkflow(workspaceId: string, userId: string, input: { name: string; description?: string; folderId?: string | null; definition?: unknown }) {
  await assertWorkflowQuota(workspaceId);
  let def = emptyDefinition();
  if (input.definition) {
    const v = validateWorkflow(input.definition, getRegistry());
    if (!v.definition) throw new AppError("Invalid workflow definition", 400, "validation", v.issues);
    def = stripForeignCredentials(v.definition, await knownCredentialIds(workspaceId));
  }
  if (input.folderId) await assertFolder(workspaceId, input.folderId);
  const wf = await prisma.workflow.create({
    data: { workspaceId, name: input.name, description: input.description, folderId: input.folderId ?? null, draft: def as object, createdById: userId },
  });
  await syncNodeMetadata(wf.id, workspaceId, def);
  return wf;
}

/** On import/duplicate across workspaces, drop credential references that aren't ours. */
export function stripForeignCredentials(def: WorkflowDefinition, known: Set<string>): WorkflowDefinition {
  return {
    ...def,
    nodes: def.nodes.map((n) => {
      if (!n.credentials) return n;
      const kept = Object.fromEntries(Object.entries(n.credentials).filter(([, id]) => known.has(id)));
      return { ...n, credentials: Object.keys(kept).length ? kept : undefined };
    }),
  };
}

async function assertFolder(workspaceId: string, folderId: string) {
  const f = await prisma.workflowFolder.findFirst({ where: { id: folderId, workspaceId } });
  if (!f) throw notFound("Folder");
}

export async function saveDraft(workspaceId: string, id: string, input: { name?: string; description?: string | null; definition?: unknown; folderId?: string | null; tags?: string[]; expectedUpdatedAt?: string }) {
  const wf = await getWorkflow(workspaceId, id);
  if (input.expectedUpdatedAt && new Date(input.expectedUpdatedAt).getTime() < wf.draftUpdatedAt.getTime() - 1000) {
    throw new AppError("This workflow was changed by someone else. Reload to get the latest version.", 409, "conflict");
  }
  const data: Prisma.WorkflowUpdateInput = {};
  let issues: unknown[] = [];
  if (input.definition !== undefined) {
    const parsed = workflowDefinitionSchema.safeParse(input.definition);
    if (!parsed.success) throw new AppError("Invalid workflow definition", 400, "validation", parsed.error.flatten());
    await assertCredentialsInWorkspace(workspaceId, parsed.data);
    const v = validateWorkflow(parsed.data, getRegistry(), { knownCredentialIds: await knownCredentialIds(workspaceId) });
    issues = v.issues;
    data.draft = parsed.data as object;
    data.draftUpdatedAt = new Date();
    await syncNodeMetadata(id, workspaceId, parsed.data);
  }
  if (input.name !== undefined) data.name = input.name;
  if (input.description !== undefined) data.description = input.description;
  if (input.tags !== undefined) data.tags = input.tags;
  if (input.folderId !== undefined) {
    if (input.folderId) await assertFolder(workspaceId, input.folderId);
    data.folder = input.folderId ? { connect: { id: input.folderId } } : { disconnect: true };
  }
  const updated = await prisma.workflow.update({ where: { id }, data });
  return { workflow: updated, issues };
}

async function syncNodeMetadata(workflowId: string, workspaceId: string, def: WorkflowDefinition) {
  await prisma.$transaction([
    prisma.workflowNodeMetadata.deleteMany({ where: { workflowId } }),
    prisma.workflowNodeMetadata.createMany({
      data: def.nodes.map((n) => ({ workflowId, workspaceId, nodeId: n.id, nodeType: n.type, nodeName: n.name, credentialId: Object.values(n.credentials ?? {})[0] ?? null })),
    }),
  ]);
}

/** Publish the current draft as a new immutable version. Active workflows switch to it atomically. */
export async function publishWorkflow(workspaceId: string, id: string, userId: string, notes?: string) {
  const wf = await getWorkflow(workspaceId, id);
  const v = validateWorkflow(wf.draft, getRegistry(), { mode: "publish", knownCredentialIds: await knownCredentialIds(workspaceId) });
  if (!v.ok || !v.definition) throw new AppError("Fix the validation errors before publishing", 400, "validation", v.issues);
  await assertDefinitionAllowed(workspaceId, v.definition);
  const last = await prisma.workflowVersion.findFirst({ where: { workflowId: id }, orderBy: { version: "desc" } });
  const version = await prisma.workflowVersion.create({
    data: { workflowId: id, workspaceId, version: (last?.version ?? 0) + 1, definition: { ...v.definition, name: wf.name } as object, notes, createdById: userId },
  });
  const isActive = wf.status === "ACTIVE";
  if (isActive) await activateTriggers(workspaceId, id, v.definition);
  await prisma.workflow.update({ where: { id }, data: { activeVersionId: version.id, status: isActive ? "ACTIVE" : wf.status === "DRAFT" ? "INACTIVE" : wf.status } });
  return { version, issues: v.issues };
}

export async function setActive(workspaceId: string, id: string, active: boolean) {
  const wf = await getWorkflow(workspaceId, id);
  if (active) {
    if (!wf.activeVersionId) throw new AppError("Publish the workflow before activating it", 400, "not_published");
    const ver = await prisma.workflowVersion.findUniqueOrThrow({ where: { id: wf.activeVersionId } });
    const def = workflowDefinitionSchema.parse(ver.definition);
    const reg = getRegistry();
    if (!def.nodes.some((n) => !n.disabled && reg.get(n.type, n.typeVersion)?.trigger && reg.get(n.type, n.typeVersion)?.trigger !== "manual")) {
      throw new AppError("Only manual triggers found — add a webhook, schedule, form or polling trigger to activate", 400, "no_trigger");
    }
    await activateTriggers(workspaceId, id, def);
    return prisma.workflow.update({ where: { id }, data: { status: "ACTIVE" } });
  }
  const ver = wf.activeVersionId ? await prisma.workflowVersion.findUnique({ where: { id: wf.activeVersionId } }) : null;
  await deactivateTriggers(id, ver ? workflowDefinitionSchema.parse(ver.definition) : null);
  return prisma.workflow.update({ where: { id }, data: { status: wf.activeVersionId ? "INACTIVE" : "DRAFT" } });
}

export async function restoreVersion(workspaceId: string, id: string, versionId: string) {
  await getWorkflow(workspaceId, id);
  const ver = await prisma.workflowVersion.findFirst({ where: { id: versionId, workflowId: id, workspaceId } });
  if (!ver) throw notFound("Version");
  return prisma.workflow.update({ where: { id }, data: { draft: ver.definition as object, draftUpdatedAt: new Date() } });
}

export async function softDelete(workspaceId: string, id: string) {
  const wf = await getWorkflow(workspaceId, id);
  if (wf.status === "ACTIVE") await setActive(workspaceId, id, false);
  await prisma.webhook.deleteMany({ where: { workflowId: id } });
  return prisma.workflow.update({ where: { id }, data: { deletedAt: new Date(), status: "INACTIVE" } });
}
