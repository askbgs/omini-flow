"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthForm } from "@/features/auth/auth-form";

export default function Page() {
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset password</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">We&apos;ll email you a link to choose a new password.</p>
      {done ? <div className="rounded-lg border bg-accent/50 p-4 text-sm">{done}</div> : (
        <AuthForm endpoint="/api/auth/forgot-password" submitLabel="Send reset link" fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email" }]} onSuccess={(d) => setDone(d.message)} />
      )}
      <p className="mt-6 text-center text-sm"><Link href="/login" className="text-primary">Back to sign in</Link></p>
    </>
  );
}
