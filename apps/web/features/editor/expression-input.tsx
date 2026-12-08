"use client";
import { useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Braces, Plus } from "lucide-react";
import { resolveTemplate, HELPER_NAMES } from "@ominiflow/workflow-engine/src/expression";
import { Input, Textarea } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { useEditor } from "./store";
import type { FlowNode } from "./types";

function flatKeys(obj: unknown, prefix: string, depth = 0, out: string[] = []): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || depth > 2) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const p = /^[A-Za-z_$][\w$]*$/.test(k) ? `${prefix}.${k}` : `${prefix}["${k}"]`;
    out.push(p);
    if (v && typeof v === "object" && !Array.isArray(v)) flatKeys(v, p, depth + 1, out);
    if (out.length > 60) break;
  }
  return out;
}

/** Expression scope built from the last test run: lets the editor preview {{ }} values. */
export function usePreviewScope(nodeId: string) {
  const run = useEditor((s) => s.run.data);
  const nodes = useEditor((s) => s.nodes);
  const workflowId = useEditor((s) => s.workflowId);
  const name = useEditor((s) => s.name);
  return useMemo(() => {
    const input = (run[nodeId]?.input?.[0]?.[0] ?? null) as Record<string, unknown> | null;
    const refs: Record<string, unknown> = {};
    for (const n of nodes) {
      if (n.type !== "omni") continue;
      const out = run[n.id]?.output?.find((p) => p?.length) as Record<string, unknown>[] | undefined;
      if (out) refs[(n as FlowNode).data.name] = { json: out[0] ?? {}, items: out };
    }
    const now = new Date();
    return {
      hasData: Boolean(input) || Object.keys(refs).length > 0,
      inputSample: input,
      refs,
      scope: {
        $json: input ?? {},
        $item: { json: input ?? {} },
        $itemIndex: 0,
        $input: { item: input ?? {}, count: 1 },
        $items: input ? [input] : [],
        $node: refs,
        $workflow: { id: workflowId, name },
        $execution: { id: "preview", mode: "manual", isTest: true },
        $vars: (useEditor.getState().settings.variables as Record<string, string>) ?? {},
        $trigger: {},
        $now: now.toISOString(),
        $today: now.toISOString().slice(0, 10),
      },
    };
  }, [run, nodes, nodeId, workflowId, name]);
}

export function ExpressionInput({ nodeId, value, onChange, multiline, placeholder, mono, allowExpressions = true }: {
  nodeId: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  placeholder?: string;
  mono?: boolean;
  allowExpressions?: boolean;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const preview = usePreviewScope(nodeId);
  const [focused, setFocused] = useState(false);
  const isExpr = typeof value === "string" && value.includes("{{");
  let result: { ok: boolean; text: string } | null = null;
  if (isExpr) {
    try {
      const v = resolveTemplate(value, preview.scope);
      result = { ok: true, text: typeof v === "string" ? v : JSON.stringify(v) };
    } catch (e) {
      result = { ok: false, text: (e as Error).message };
    }
  }
  const insert = (expr: string) => {
    const el = ref.current;
    const token = `{{ ${expr} }}`;
    if (!el) return onChange(`${value ?? ""}${token}`);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(`${value.slice(0, start)}${token}${value.slice(end)}`);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const jsonKeys = preview.inputSample ? flatKeys(preview.inputSample, "$json") : [];
  const nodeKeys = Object.entries(preview.refs).flatMap(([n, r]) => flatKeys((r as any).json, `$node["${n}"].json`).slice(0, 8));
  const upstream = useEditor(useShallow((s) => s.nodes.filter((n) => n.type === "omni" && n.id !== nodeId).map((n) => (n as FlowNode).data.name)));
  const cls = cn(isExpr && "border-violet-400/60 bg-violet-50/40 dark:bg-violet-500/5", (mono || isExpr) && "font-mono text-xs");
  return (
    <div className="space-y-1">
      <div className="relative">
        {multiline ? (
          <Textarea ref={ref} className={cn("min-h-[72px] pr-9", cls)} value={value ?? ""} placeholder={placeholder} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <Input ref={ref} className={cn("pr-9", cls)} value={value ?? ""} placeholder={placeholder} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChange={(e) => onChange(e.target.value)} />
        )}
        {allowExpressions && (
          <Dropdown>
            <DropdownTrigger className="absolute right-1.5 top-1.5 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-violet-600" title="Insert expression">
              <Braces className="h-4 w-4" />
            </DropdownTrigger>
            <DropdownContent className="max-h-80 w-72 overflow-y-auto">
              <DropdownLabel>Current item</DropdownLabel>
              {jsonKeys.length ? jsonKeys.slice(0, 25).map((k) => <DropdownItem key={k} onSelect={() => insert(k)}><code className="text-xs">{k}</code></DropdownItem>) : <DropdownItem onSelect={() => insert("$json.")}><code className="text-xs">$json.field</code><span className="ml-auto text-[10px] text-muted-foreground">run to see fields</span></DropdownItem>}
              {(nodeKeys.length > 0 || upstream.length > 0) && <><DropdownSeparator /><DropdownLabel>Other nodes</DropdownLabel></>}
              {nodeKeys.length ? nodeKeys.map((k) => <DropdownItem key={k} onSelect={() => insert(k)}><code className="truncate text-xs">{k}</code></DropdownItem>)
                : upstream.slice(0, 10).map((n) => <DropdownItem key={n} onSelect={() => insert(`$node["${n}"].json`)}><code className="truncate text-xs">$node[&quot;{n}&quot;].json</code></DropdownItem>)}
              <DropdownSeparator />
              <DropdownLabel>Workflow</DropdownLabel>
              {["$now", "$today", "$workflow.id", "$workflow.name", "$execution.id", "$vars.NAME", "$trigger", "$itemIndex"].map((k) => <DropdownItem key={k} onSelect={() => insert(k)}><code className="text-xs">{k}</code></DropdownItem>)}
              <DropdownSeparator />
              <DropdownLabel>Helpers</DropdownLabel>
              {HELPER_NAMES.map((h) => <DropdownItem key={h} onSelect={() => insert(`${h}()`)}><Plus className="h-3 w-3" /><code className="text-xs">{h}()</code></DropdownItem>)}
            </DropdownContent>
          </Dropdown>
        )}
      </div>
      {isExpr && (focused || !result?.ok) && (
        <div className={cn("rounded-md px-2 py-1 font-mono text-[11px]", result?.ok ? "bg-muted text-muted-foreground" : "bg-destructive/10 text-destructive")}>
          {result?.ok ? (preview.hasData ? <>= {result.text.slice(0, 300) || "(empty)"}</> : <>Preview: run the workflow once to see data. = {result.text.slice(0, 120)}</>) : result?.text}
        </div>
      )}
    </div>
  );
}
