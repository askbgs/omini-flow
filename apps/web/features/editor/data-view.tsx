"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Item inspector: table for flat objects, JSON otherwise. */
export function DataView({ items, empty = "No data" }: { items: unknown[] | undefined; empty?: string }) {
  const [mode, setMode] = useState<"table" | "json">("table");
  if (!items || items.length === 0) return <p className="p-3 text-xs text-muted-foreground">{empty}</p>;
  const objs = items.filter((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown>[];
  const cols = [...new Set(objs.flatMap((o) => Object.keys(o)))].slice(0, 12);
  const tableable = objs.length === items.length && cols.length > 0;
  return (
    <div>
      <div className="flex items-center justify-between px-1 pb-2">
        <span className="text-[11px] text-muted-foreground">{items.length} item{items.length === 1 ? "" : "s"}</span>
        <div className="flex gap-1 text-[11px]">
          {(["table", "json"] as const).map((m) => <button key={m} onClick={() => setMode(m)} className={cn("rounded px-2 py-0.5", mode === m ? "bg-accent font-medium" : "text-muted-foreground")}>{m}</button>)}
        </div>
      </div>
      {mode === "table" && tableable ? (
        <div className="scrollbar-thin max-h-[420px] overflow-auto rounded-lg border">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-muted"><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1.5 text-left font-medium">{c}</th>)}</tr></thead>
            <tbody className="divide-y">
              {objs.slice(0, 200).map((o, i) => (
                <tr key={i}>{cols.map((c) => { const v = o[c]; return <td key={c} className="max-w-[180px] truncate px-2 py-1 font-mono" title={typeof v === "object" ? JSON.stringify(v) : String(v ?? "")}>{v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className="scrollbar-thin max-h-[420px] overflow-auto rounded-lg bg-muted p-2 font-mono text-[11px] leading-relaxed">{JSON.stringify(items.slice(0, 100), null, 2)}</pre>
      )}
    </div>
  );
}
