import { NodeRegistry } from "@ominiflow/workflow-engine";
import { triggerNodes } from "./triggers";
import { logicNodes } from "./logic";
import { dataNodes } from "./data";
import { apiNodes } from "./api";
import { databaseNodes } from "./database";
import { aiNodes } from "./ai";
import { credentialTypes } from "./credentials";

export { scheduleToCron } from "./triggers";
export { applyHttpAuth, credentialTypes } from "./credentials";
export { parseCsv } from "./data";
export { buildStatement, quoteIdent } from "./db/driver";

/** All built-in nodes. Add a module here to ship a new integration — the engine needs no changes. */
export const builtinNodes = [...triggerNodes, ...logicNodes, ...dataNodes, ...apiNodes, ...databaseNodes, ...aiNodes];

let singleton: NodeRegistry | null = null;

export function createRegistry(): NodeRegistry {
  const r = new NodeRegistry();
  for (const n of builtinNodes) r.register(n);
  for (const c of credentialTypes) r.registerCredentialType(c);
  return r;
}

export function getRegistry(): NodeRegistry {
  singleton ??= createRegistry();
  return singleton;
}
