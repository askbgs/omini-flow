import type { NextRequest } from "next/server";
import { handleWebhook } from "@/lib/server/webhooks";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string }> };
const handle = async (req: NextRequest, { params }: Ctx) => handleWebhook(req, (await params).path, false);

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
