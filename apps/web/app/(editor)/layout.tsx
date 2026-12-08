import { requireMe } from "@/lib/server/session";
import { SessionProvider } from "@/lib/client/session";

export const dynamic = "force-dynamic";

export default async function EditorLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  return <SessionProvider initial={me}>{children}</SessionProvider>;
}
