import { NextResponse } from "next/server";
import { prisma } from "@ominiflow/database";
import { redis } from "@ominiflow/queue";

export const dynamic = "force-dynamic";

export async function GET() {
  const checks: Record<string, string> = {};
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
  } catch (e) {
    checks.database = (e as Error).message;
  }
  try {
    checks.redis = (await redis().ping()) === "PONG" ? "ok" : "unexpected";
  } catch (e) {
    checks.redis = (e as Error).message;
  }
  const ok = Object.values(checks).every((v) => v === "ok");
  return NextResponse.json({ ok, checks, service: "web" }, { status: ok ? 200 : 503 });
}
