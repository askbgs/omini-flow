"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Logo } from "@/components/logo";
import { api } from "@/lib/client/api";

export default function Onboarding() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <Logo className="mb-8" />
        <h1 className="text-xl font-semibold">Create a workspace</h1>
        <p className="mb-6 mt-1 text-sm text-muted-foreground">Workspaces keep workflows, credentials and executions separate.</p>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setLoading(true); setErr(null);
          try { await api("/api/workspaces", { body: { name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }); router.push("/dashboard"); router.refresh(); }
          catch (e: any) { setErr(e.message); } finally { setLoading(false); }
        }}>
          <Field label="Workspace name" error={err ?? undefined}><Input required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button className="w-full" variant="navy" loading={loading}>Continue</Button>
        </form>
      </div>
    </div>
  );
}
