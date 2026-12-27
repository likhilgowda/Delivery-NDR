import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { TmsClient } from "@/lib/tms/client";
import { getOrCreateActiveConversationForNdr } from "@/lib/services/conversation";

const SandboxNdrSchema = z.object({
  reason_code: z.string().min(1).default("CUSTOMER_NOT_REACHABLE"),
  language: z.string().optional().default("en"),
  customer_name: z.string().optional().default("Demo Customer"),
});

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "DATABASE_URL is missing. Configure PostgreSQL first." },
      { status: 503 }
    );
  }
  if (!process.env.TMS_API_KEY) {
    return NextResponse.json(
      { error: "TMS_API_KEY is missing. Set TMS_API_KEY in .env.local." },
      { status: 400 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const parsed = SandboxNdrSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const client = new TmsClient({ apiKey: process.env.TMS_API_KEY });
    const ndr = await client.createSandboxNdr(parsed.data);
    const { conversation, shipment } = await getOrCreateActiveConversationForNdr(ndr);
    return NextResponse.json({
      ok: true,
      awb: shipment.awb,
      ndrId: shipment.ndrId,
      conversationId: conversation.id,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create sandbox NDR";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
