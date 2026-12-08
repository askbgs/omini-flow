import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ominiflow/database";
import { enqueueResume, rateLimit } from "@ominiflow/queue";
import { safeEqual } from "@ominiflow/shared";
import { clientIp } from "@/lib/server/api";
import { resumeToken } from "@/lib/server/auth";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ execId: string }> };

/**
 * Public, signed resume URL for Wait nodes in "resume URL" mode (approval flows).
 * GET ?approved=true or POST a JSON body — the data becomes the Wait node's output.
 */
async function handle(req: NextRequest, { params }: Ctx) {
  const { execId } = await params;
  const rl = await rateLimit(`resume:${clientIp(req)}`, 30, 60);
  if (!rl.allowed) return NextResponse.json({ error: "Rate limited" }, { status: 429 });
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(execId) || !safeEqual(token, resumeToken(execId))) return NextResponse.json({ error: "Invalid resume link" }, { status: 403 });
  const exe = await prisma.execution.findUnique({ where: { id: execId }, select: { status: true, state: true } });
  const waiting = (exe?.state as any)?.waiting;
  if (!exe || exe.status !== "WAITING" || !waiting?.external) return NextResponse.json({ error: "This execution is not waiting for a resume" }, { status: 409 });
  let data: Record<string, unknown> = {};
  if (req.method === "POST") data = ((await req.json().catch(() => ({}))) as Record<string, unknown>) ?? {};
  for (const [k, v] of req.nextUrl.searchParams) if (k !== "token") data[k] = v === "true" ? true : v === "false" ? false : v;
  const seq = Object.keys((exe.state as any)?.completed ?? {}).length;
  await enqueueResume(execId, { external: true, resumeItems: [{ json: { ...data, resumedAt: new Date().toISOString() } }], seq });
  if (req.method === "GET" && req.headers.get("accept")?.includes("text/html")) {
    return new NextResponse("<!doctype html><title>Thanks</title><body style=\"font-family:system-ui;padding:40px\"><h2>Thanks — the workflow will continue.</h2></body>", { headers: { "content-type": "text/html" } });
  }
  return NextResponse.json({ ok: true });
}
export { handle as GET, handle as POST };
