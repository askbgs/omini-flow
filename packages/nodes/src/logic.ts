import { z } from "zod";
import { defineNode, NodeOperationError, type Item } from "@ominiflow/node-sdk";
import { cfg, conditionsSchema, evalConditions, evalCondition, getPath, OPERATORS, passthrough, type Condition } from "./util";

const main = [{ name: "main" }];

export const ifNode = defineNode({
  type: "logic.if",
  version: 1,
  name: "IF",
  description: "Route items to true / false based on conditions",
  category: "logic",
  icon: "GitBranch",
  color: "#22c55e",
  inputs: main,
  outputs: [{ name: "true", label: "true" }, { name: "false", label: "false" }],
  fields: [{ name: "conditions", label: "Conditions", type: "conditions", required: true, default: { combinator: "and", conditions: [] } }],
  configSchema: cfg({ conditions: conditionsSchema }),
  async execute(ctx) {
    const t: Item[] = [];
    const f: Item[] = [];
    ctx.items.forEach((it, i) => (evalConditions(ctx.param("conditions", i)) ? t : f).push({ ...it, pairedItem: i }));
    return { outputs: [t, f] };
  },
});

const ruleSchema = z.object({ left: z.unknown(), operator: z.enum(OPERATORS.map((o) => o.value) as [string, ...string[]]), right: z.unknown().optional(), label: z.string().optional() });

export const switchNode = defineNode({
  type: "logic.switch",
  version: 1,
  name: "Switch",
  description: "Route items to one of several outputs by rules",
  category: "logic",
  icon: "Split",
  color: "#22c55e",
  inputs: main,
  outputs: [{ name: "fallback" }],
  dynamicOutputs: (c) => {
    const rules = Array.isArray(c.rules) ? (c.rules as { label?: string }[]) : [];
    return [...rules.map((r, i) => ({ name: `rule${i}`, label: r.label || `Rule ${i + 1}` })), { name: "fallback", label: "Fallback" }];
  },
  fields: [
    { name: "rules", label: "Rules (first match wins)", type: "list", description: "Each rule: left value, operator, right value, optional label" },
    { name: "allMatches", label: "Send to all matching outputs", type: "boolean", default: false },
  ],
  configSchema: cfg({ rules: z.array(ruleSchema).default([]), allMatches: z.boolean().default(false) }),
  async execute(ctx) {
    const rulesRaw = (ctx.rawConfig.rules as unknown[]) ?? [];
    const outs: Item[][] = [...rulesRaw.map(() => [] as Item[]), []];
    const all = Boolean(ctx.rawConfig.allMatches);
    ctx.items.forEach((it, i) => {
      const rules = ctx.param<Condition[]>("rules", i) ?? [];
      let matched = false;
      for (let r = 0; r < rules.length; r++) {
        if (evalCondition(rules[r])) {
          outs[r].push({ ...it, pairedItem: i });
          matched = true;
          if (!all) break;
        }
      }
      if (!matched) outs[outs.length - 1].push({ ...it, pairedItem: i });
    });
    return { outputs: outs };
  },
});

export const mergeNode = defineNode({
  type: "logic.merge",
  version: 1,
  name: "Merge",
  description: "Combine data from two inputs",
  category: "logic",
  icon: "Merge",
  color: "#22c55e",
  inputs: [{ name: "input1", label: "Input 1" }, { name: "input2", label: "Input 2" }],
  outputs: main,
  waitForAllInputs: true,
  fields: [
    {
      name: "mode",
      label: "Mode",
      type: "select",
      default: "append",
      options: [
        { label: "Append (input 1 then input 2)", value: "append" },
        { label: "Combine by position", value: "position" },
        { label: "Combine by matching field", value: "key" },
        { label: "Keep input 1 only", value: "input1" },
        { label: "Keep input 2 only", value: "input2" },
      ],
    },
    { name: "key1", label: "Field in input 1", type: "string", showIf: { mode: ["key"] }, expressions: false },
    { name: "key2", label: "Field in input 2", type: "string", showIf: { mode: ["key"] }, expressions: false },
    { name: "join", label: "Join type", type: "select", default: "inner", options: [{ label: "Inner", value: "inner" }, { label: "Left (keep all of input 1)", value: "left" }], showIf: { mode: ["key"] } },
  ],
  configSchema: cfg({
    mode: z.enum(["append", "position", "key", "input1", "input2"]).default("append"),
    key1: z.string().optional(),
    key2: z.string().optional(),
    join: z.enum(["inner", "left"]).default("inner"),
  }),
  async execute(ctx) {
    const [a = [], b = []] = ctx.inputs;
    const c = ctx.rawConfig as { mode?: string; key1?: string; key2?: string; join?: string };
    switch (c.mode ?? "append") {
      case "input1":
        return { outputs: [a] };
      case "input2":
        return { outputs: [b] };
      case "position": {
        const n = Math.max(a.length, b.length);
        return { outputs: [Array.from({ length: n }, (_, i) => ({ json: { ...(a[i]?.json ?? {}), ...(b[i]?.json ?? {}) }, pairedItem: i }))] };
      }
      case "key": {
        if (!c.key1 || !c.key2) throw new NodeOperationError("Both match fields are required");
        const idx = new Map<string, Item[]>();
        for (const it of b) {
          const k = String(getPath(it.json, c.key2!));
          idx.set(k, [...(idx.get(k) ?? []), it]);
        }
        const out: Item[] = [];
        a.forEach((it, i) => {
          const matches = idx.get(String(getPath(it.json, c.key1!)));
          if (matches) for (const m of matches) out.push({ json: { ...it.json, ...m.json }, pairedItem: i });
          else if (c.join === "left") out.push({ ...it, pairedItem: i });
        });
        return { outputs: [out] };
      }
      default:
        return { outputs: [[...a, ...b]] };
    }
  },
});

export const filterNode = defineNode({
  type: "logic.filter",
  version: 1,
  name: "Filter",
  description: "Keep only items that match conditions",
  category: "logic",
  icon: "Filter",
  color: "#22c55e",
  inputs: main,
  outputs: [{ name: "kept", label: "Kept" }, { name: "discarded", label: "Discarded" }],
  fields: [{ name: "conditions", label: "Conditions", type: "conditions", required: true, default: { combinator: "and", conditions: [] } }],
  configSchema: cfg({ conditions: conditionsSchema }),
  async execute(ctx) {
    const kept: Item[] = [];
    const dropped: Item[] = [];
    ctx.items.forEach((it, i) => (evalConditions(ctx.param("conditions", i)) ? kept : dropped).push({ ...it, pairedItem: i }));
    return { outputs: [kept, dropped] };
  },
});

export const loopNode = defineNode({
  type: "logic.loop",
  version: 1,
  name: "Loop Over Items",
  description: "Split an array field into one item per element — downstream nodes run once per element",
  category: "logic",
  icon: "Repeat",
  color: "#22c55e",
  inputs: main,
  outputs: main,
  fields: [
    { name: "field", label: "Array field path", type: "string", required: true, placeholder: "articles", expressions: false, description: "Leave empty to loop over incoming items as-is" },
    { name: "includeParent", label: "Include other fields from the parent item", type: "boolean", default: false },
    { name: "maxItems", label: "Max iterations", type: "number", default: 1000 },
  ],
  configSchema: cfg({ field: z.string().default(""), includeParent: z.boolean().default(false), maxItems: z.coerce.number().int().min(1).max(100_000).default(1000) }),
  async execute(ctx) {
    const c = ctx.rawConfig as { field?: string; includeParent?: boolean; maxItems?: number };
    const max = c.maxItems ?? 1000;
    if (!c.field) return { outputs: [ctx.items.slice(0, max).map((it, i) => ({ json: { ...it.json, $index: i }, pairedItem: i }))] };
    const out: Item[] = [];
    ctx.items.forEach((it, i) => {
      const arr = getPath(it.json, c.field!);
      if (!Array.isArray(arr)) throw new NodeOperationError(`Field "${c.field}" is not an array on item ${i}`);
      arr.forEach((el, j) => {
        const base = el && typeof el === "object" && !Array.isArray(el) ? (el as Record<string, unknown>) : { value: el };
        out.push({ json: c.includeParent ? { ...it.json, ...base, $index: j } : { ...base, $index: j }, pairedItem: i });
      });
    });
    if (out.length > max) throw new NodeOperationError(`Loop would produce ${out.length} items (max ${max})`);
    return { outputs: [out] };
  },
});

export const splitInBatches = defineNode({
  type: "logic.splitInBatches",
  version: 1,
  name: "Split in Batches",
  description: "Group items into batches of N — each batch becomes one item",
  category: "logic",
  icon: "Layers",
  color: "#22c55e",
  inputs: main,
  outputs: main,
  fields: [
    { name: "batchSize", label: "Batch size", type: "number", default: 10, required: true },
    { name: "outputField", label: "Batch field name", type: "string", default: "items", expressions: false },
  ],
  configSchema: cfg({ batchSize: z.coerce.number().int().min(1).max(10_000).default(10), outputField: z.string().default("items") }),
  async execute(ctx) {
    const size = Number(ctx.rawConfig.batchSize ?? 10);
    const field = String(ctx.rawConfig.outputField ?? "items");
    const total = Math.ceil(ctx.items.length / size);
    const out: Item[] = [];
    for (let b = 0; b < total; b++) {
      out.push({ json: { [field]: ctx.items.slice(b * size, (b + 1) * size).map((i) => i.json), batchIndex: b, batchCount: total } });
    }
    return { outputs: [out] };
  },
});

const UNIT_MS: Record<string, number> = { seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

export const waitNode = defineNode({
  type: "logic.wait",
  version: 1,
  name: "Wait",
  description: "Pause the execution (persisted — survives restarts) for a duration, until a date, or until resumed via URL",
  category: "logic",
  icon: "Hourglass",
  color: "#22c55e",
  inputs: main,
  outputs: main,
  fields: [
    {
      name: "mode",
      label: "Resume",
      type: "select",
      default: "duration",
      options: [
        { label: "After a time interval", value: "duration" },
        { label: "At a specific date/time", value: "until" },
        { label: "When the resume URL is called (approval)", value: "webhook" },
      ],
    },
    { name: "amount", label: "Amount", type: "number", default: 1, showIf: { mode: ["duration"] } },
    { name: "unit", label: "Unit", type: "select", default: "minutes", options: Object.keys(UNIT_MS).map((u) => ({ label: u, value: u })), showIf: { mode: ["duration"] } },
    { name: "until", label: "Resume at (ISO date)", type: "string", showIf: { mode: ["until"] } },
    { name: "timeoutHours", label: "Give up after (hours)", type: "number", default: 168, showIf: { mode: ["webhook"] } },
  ],
  configSchema: cfg({
    mode: z.enum(["duration", "until", "webhook"]).default("duration"),
    amount: z.coerce.number().min(0).default(1),
    unit: z.enum(["seconds", "minutes", "hours", "days"]).default("minutes"),
    until: z.string().optional(),
    timeoutHours: z.coerce.number().min(1).max(24 * 90).default(168),
  }),
  docs: "Resume URL (webhook mode): POST /api/executions/{executionId}/resume?token=… — the body becomes the node's output. The token is shown in the execution view.",
  async execute(ctx) {
    const mode = String(ctx.rawConfig.mode ?? "duration");
    if (mode === "webhook") {
      const hours = Number(ctx.param("timeoutHours") ?? 168);
      return { outputs: [ctx.items], wait: { until: new Date(Date.now() + hours * 3_600_000), external: true } };
    }
    let until: Date;
    if (mode === "until") {
      until = new Date(String(ctx.param("until")));
      if (Number.isNaN(until.getTime())) throw new NodeOperationError("Invalid resume date");
    } else {
      until = new Date(Date.now() + Number(ctx.param("amount") ?? 1) * UNIT_MS[String(ctx.rawConfig.unit ?? "minutes")]);
    }
    return { outputs: [ctx.items], wait: { until } };
  },
});

export const delayNode = defineNode({
  type: "logic.delay",
  version: 1,
  name: "Delay",
  description: "Short in-process pause (max 5 minutes). Use Wait for longer pauses.",
  category: "logic",
  icon: "Timer",
  color: "#22c55e",
  inputs: main,
  outputs: main,
  fields: [{ name: "ms", label: "Delay (ms)", type: "number", default: 1000, required: true }],
  configSchema: cfg({ ms: z.coerce.number().int().min(0).max(300_000).default(1000) }),
  async execute(ctx) {
    const ms = Math.min(300_000, Math.max(0, Number(ctx.param("ms") ?? 1000)));
    await new Promise<void>((res, rej) => {
      const t = setTimeout(res, ms);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(t);
        rej(new Error("Delay aborted"));
      });
    });
    return passthrough(ctx);
  },
});

export const stopAndError = defineNode({
  type: "logic.stopAndError",
  version: 1,
  name: "Stop and Error",
  description: "Fail the execution with a custom error message",
  category: "logic",
  icon: "OctagonX",
  color: "#ef4444",
  inputs: main,
  outputs: [],
  fields: [{ name: "message", label: "Error message", type: "string", required: true, default: "Workflow stopped" }],
  configSchema: cfg({ message: z.string().min(1) }),
  async execute(ctx) {
    throw new NodeOperationError(String(ctx.param("message") ?? "Workflow stopped"));
  },
});

export const noOp = defineNode({
  type: "logic.noop",
  version: 1,
  name: "No Operation",
  description: "Pass items through unchanged",
  category: "logic",
  icon: "ArrowRight",
  color: "#94a3b8",
  inputs: main,
  outputs: main,
  fields: [],
  configSchema: cfg({}),
  async execute(ctx) {
    return passthrough(ctx);
  },
});

export const logicNodes = [ifNode, switchNode, mergeNode, filterNode, loopNode, splitInBatches, waitNode, delayNode, stopAndError, noOp];
