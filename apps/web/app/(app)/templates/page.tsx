"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LayoutTemplate } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/card";
import { NodeIcon } from "@/components/node-icon";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { cn } from "@/lib/utils";

const CATEGORIES = ["All", "Business automation", "AI automation", "Marketing automation", "Database automation", "Email automation", "Customer support automation", "Social media automation", "Developer automation", "Custom"];

export default function Templates() {
  const { path, ws, can } = useWorkspace();
  const router = useRouter();
  const [cat, setCat] = useState("All");
  const [busy, setBusy] = useState<string | null>(null);
  const t = useQuery({ queryKey: ["templates", ws.id], queryFn: () => api(path("/templates")) });
  const nodes = useQuery({ queryKey: ["nodes", ws.id], queryFn: () => api(path("/nodes")), staleTime: Infinity });
  const catalog = new Map((nodes.data?.nodes ?? []).map((n: any) => [n.type, n]));
  const items = (t.data?.templates ?? []).filter((x: any) => cat === "All" || x.category === cat);
  return (
    <>
      <PageHeader title="Templates" description="Production-ready automations you can install and adapt." />
      <div className="mb-5 flex flex-wrap gap-2">
        {CATEGORIES.map((c) => <button key={c} onClick={() => setCat(c)} className={cn("rounded-full border px-3 py-1 text-xs", cat === c ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>{c}</button>)}
      </div>
      {t.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-48" />)}</div>
      : !items.length ? <EmptyState icon={<LayoutTemplate className="h-5 w-5" />} title="No templates in this category" />
      : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((x: any) => (
            <Card key={x.id} className="flex flex-col p-5">
              <div className="flex items-center gap-2"><Badge tone="info">{x.category}</Badge>{x.scope === "workspace" && <Badge tone="purple">Workspace</Badge>}</div>
              <h3 className="mt-3 font-semibold">{x.name}</h3>
              <p className="mt-1 flex-1 text-sm text-muted-foreground">{x.description}</p>
              <div className="mt-4 flex -space-x-1">
                {x.nodeTypes.slice(0, 7).map((nt: string) => { const n: any = catalog.get(nt); return <NodeIcon key={nt} name={n?.icon ?? "Box"} color={n?.color} size="sm" className="ring-2 ring-card" />; })}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-xs text-muted-foreground">{x.installs} installs</span>
                {can("EDITOR") && <Button size="sm" loading={busy === x.id} onClick={async () => {
                  setBusy(x.id);
                  try { const r = await api(path(`/templates/${x.id}/install`), { method: "POST" }); toast.success("Template installed"); router.push(`/workflows/${r.workflow.id}`); }
                  catch (e) { toast.error(errorMessages(e).join("\n")); setBusy(null); }
                }}>Use template</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
