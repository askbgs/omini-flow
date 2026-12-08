import { requireMe } from "@/lib/server/session";
import { SessionProvider } from "@/lib/client/session";
import { AppShell } from "@/features/shell/app-shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  return (
    <SessionProvider initial={me}>
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
