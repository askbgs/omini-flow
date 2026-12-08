import { prisma } from "@ominiflow/database";
import { decryptJson, encryptJson, maskSecret } from "@ominiflow/shared";
import { getRegistry } from "@ominiflow/nodes";
import { AppError, notFound } from "./errors";

/** AAD binds each ciphertext to its workspace + credential id. */
const aad = (workspaceId: string, id: string) => `${workspaceId}:${id}`;

function validate(type: string, data: Record<string, unknown>) {
  const def = getRegistry().getCredentialType(type);
  if (!def) throw new AppError(`Unknown credential type ${type}`);
  const r = def.schema.safeParse(data);
  if (!r.success) throw new AppError("Invalid credential data", 400, "validation", r.error.flatten());
  return { def, data: r.data as Record<string, unknown> };
}

function preview(type: string, data: Record<string, unknown>) {
  const def = getRegistry().getCredentialType(type)!;
  const out: Record<string, string> = {};
  for (const f of def.fields) {
    const v = data[f.name];
    if (v === undefined || v === null || v === "") continue;
    out[f.name] = f.secret ? maskSecret(String(v)) : String(v);
  }
  return out;
}

export async function createCredential(workspaceId: string, userId: string, input: { name: string; type: string; data: Record<string, unknown> }) {
  const { data } = validate(input.type, input.data);
  const id = crypto.randomUUID();
  return prisma.credential.create({
    data: {
      id,
      workspaceId,
      name: input.name,
      type: input.type,
      encryptedData: encryptJson(data, aad(workspaceId, id)),
      maskedPreview: preview(input.type, data),
      createdById: userId,
    },
    select: { id: true, name: true, type: true, maskedPreview: true, createdAt: true },
  });
}

/**
 * Update / rotate. Secret fields left empty keep their stored value, so the UI never
 * needs the plaintext. Every update re-encrypts with a fresh IV.
 */
export async function updateCredential(workspaceId: string, id: string, input: { name?: string; data?: Record<string, unknown> }) {
  const cred = await prisma.credential.findFirst({ where: { id, workspaceId, deletedAt: null } });
  if (!cred) throw notFound("Credential");
  let encryptedData = cred.encryptedData;
  let maskedPreview = cred.maskedPreview as object;
  let rotatedAt = cred.rotatedAt;
  if (input.data) {
    const current = decryptJson<Record<string, unknown>>(cred.encryptedData, aad(workspaceId, id));
    const merged = { ...current };
    for (const [k, v] of Object.entries(input.data)) if (v !== "" && v !== undefined && v !== null) merged[k] = v;
    const { data } = validate(cred.type, merged);
    encryptedData = encryptJson(data, aad(workspaceId, id));
    maskedPreview = preview(cred.type, data);
    rotatedAt = new Date();
  }
  return prisma.credential.update({
    where: { id },
    data: { name: input.name ?? cred.name, encryptedData, maskedPreview, rotatedAt },
    select: { id: true, name: true, type: true, maskedPreview: true, updatedAt: true, rotatedAt: true },
  });
}

/** Server-side only. Never return this to the browser. */
export async function loadCredentialData(workspaceId: string, id: string): Promise<Record<string, unknown> & { __type: string }> {
  const cred = await prisma.credential.findFirst({ where: { id, workspaceId, deletedAt: null } });
  if (!cred) throw new AppError("Credential not found or not accessible in this workspace", 404, "not_found");
  const data = decryptJson<Record<string, unknown>>(cred.encryptedData, aad(workspaceId, id));
  prisma.credential.update({ where: { id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return { ...data, __type: cred.type };
}

export async function testCredential(workspaceId: string, id: string) {
  const cred = await prisma.credential.findFirst({ where: { id, workspaceId, deletedAt: null } });
  if (!cred) throw notFound("Credential");
  const def = getRegistry().getCredentialType(cred.type);
  if (!def?.test) return { ok: true, message: "Saved. This credential type has no live connection test." };
  const data = decryptJson<Record<string, unknown>>(cred.encryptedData, aad(workspaceId, id));
  return def.test(data);
}

export async function testCredentialData(type: string, data: Record<string, unknown>) {
  const { def, data: parsed } = validate(type, data);
  if (!def.test) return { ok: true, message: "Valid. This credential type has no live connection test." };
  return def.test(parsed);
}
