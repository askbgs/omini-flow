import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Bot, Clock, Database, GitBranch, ShieldCheck, Webhook } from "lucide-react";
import { Logo } from "@/components/logo";
import { getSessionUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

const FEATURES = [
  { icon: GitBranch, title: "Visual workflow builder", text: "Drag, connect and branch. IF, Switch, Merge, loops, batches and persistent waits." },
  { icon: Bot, title: "AI workflow generator", text: "Describe the automation in plain language and get a validated, editable workflow." },
  { icon: Webhook, title: "Webhooks, forms & schedules", text: "Trigger from any service, hosted forms, cron in any timezone, or database polling." },
  { icon: Database, title: "Databases & APIs", text: "PostgreSQL, MySQL, Oracle and any HTTP / GraphQL API with secure credentials." },
  { icon: Clock, title: "Reliable execution", text: "Background workers, retries with backoff, timeouts, resumable executions." },
  { icon: ShieldCheck, title: "Secure by design", text: "AES-256-GCM vault, SSRF protection, workspace isolation, audit logs." },
];

export default async function Landing() {
  if (await getSessionUser()) redirect("/dashboard");
  return (
    <div className="gradient-navy min-h-screen text-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo light />
        <nav className="flex items-center gap-3 text-sm">
          <Link href="/login" className="rounded-lg px-3 py-2 text-blue-100 hover:text-white">Sign in</Link>
          <Link href="/register" className="rounded-lg bg-white px-4 py-2 font-medium text-navy-950 hover:bg-blue-50">Start free</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-24 pt-16">
        <p className="text-sm font-medium text-blue-300">Design. Automate. Orchestrate.</p>
        <h1 className="mt-4 max-w-3xl text-5xl font-semibold leading-[1.1] tracking-tight">The AI-powered automation platform for teams who build.</h1>
        <p className="mt-6 max-w-2xl text-lg text-blue-100/80">Connect apps, process data and orchestrate AI agents on a visual canvas — or let the AI draft the workflow for you.</p>
        <div className="mt-10 flex gap-3">
          <Link href="/register" className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-5 py-3 font-medium hover:bg-blue-400">Create free account <ArrowRight className="h-4 w-4" /></Link>
          <Link href="/login" className="rounded-lg border border-white/20 px-5 py-3 font-medium hover:bg-white/5">Sign in</Link>
        </div>
        <div className="mt-20 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl border border-white/10 bg-white/[0.03] p-6">
              <f.icon className="h-5 w-5 text-blue-300" />
              <h3 className="mt-4 font-medium">{f.title}</h3>
              <p className="mt-1 text-sm text-blue-100/70">{f.text}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
