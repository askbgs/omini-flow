"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { AuthForm } from "@/features/auth/auth-form";

function Register() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">Start with a 14-day Pro trial. No card required.</p>
      <AuthForm
        endpoint="/api/auth/register"
        submitLabel="Create account"
        fields={[
          { name: "name", label: "Full name", autoComplete: "name" },
          { name: "email", label: "Work email", type: "email", autoComplete: "email" },
          { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 10 characters with letters and numbers" },
          { name: "workspaceName", label: "Workspace name", hint: "Your team or company" },
        ]}
        onSuccess={() => { router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard?welcome=1"); router.refresh(); }}
      />
      <p className="mt-6 text-center text-sm text-muted-foreground">Already have an account? <Link href="/login" className="font-medium text-primary">Sign in</Link></p>
    </>
  );
}
export default function Page() { return <Suspense><Register /></Suspense>; }
