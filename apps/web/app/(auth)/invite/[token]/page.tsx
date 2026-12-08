"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

export default function Page() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const q = useQuery({ queryKey: ["invite", token], queryFn: () => api(`/api/invitations/${token}`), retry: false });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading invitation…</p>;
  if (q.error) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>;
  const inv = q.data;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Join {inv.workspace}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{inv.invitedBy} invited <b>{inv.email}</b> to join as <b>{inv.role.toLowerCase()}</b>.</p>
      {err && <p className="mt-4 rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{err}</p>}
      <Button className="mt-6 w-full" variant="navy" loading={loading} onClick={async () => {
        setLoading(true); setErr(null);
        try { await api(`/api/invitations/${token}`, { method: "POST" }); router.push("/dashboard"); router.refresh(); }
        catch (e: any) { if (e.status === 401) router.push(`/login?next=/invite/${token}`); else setErr(e.message); }
        finally { setLoading(false); }
      }}>Accept invitation</Button>
      <p className="mt-4 text-center text-sm text-muted-foreground">No account yet? <Link className="text-primary" href={`/register?next=/invite/${token}`}>Create one with {inv.email}</Link></p>
    </>
  );
}
