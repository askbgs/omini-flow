"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { api } from "@/lib/client/api";

function Verify() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [msg, setMsg] = useState("");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api("/api/auth/verify-email", { body: { token } }).then(() => setState("ok")).catch((e) => { setMsg(e.message); setState("error"); });
  }, [token]);
  return (
    <div className="text-center">
      {state === "loading" && <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />}
      {state === "ok" && (<><CheckCircle2 className="mx-auto h-10 w-10 text-success" /><h1 className="mt-4 text-xl font-semibold">Email verified</h1><Link href="/dashboard" className="mt-4 inline-block text-primary">Go to dashboard →</Link></>)}
      {state === "error" && (<><XCircle className="mx-auto h-10 w-10 text-destructive" /><h1 className="mt-4 text-xl font-semibold">Verification failed</h1><p className="mt-1 text-sm text-muted-foreground">{msg}</p><Link href="/settings?tab=profile" className="mt-4 inline-block text-primary">Resend from your profile</Link></>)}
    </div>
  );
}
export default function Page() { return <Suspense><Verify /></Suspense>; }
