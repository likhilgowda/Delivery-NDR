import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { TmsClient, TmsHttpError } from "@/lib/tms/client";
import { TmsNdrEvent } from "@/lib/tms/types";
import { getOrCreateActiveConversationForNdr } from "@/lib/services/conversation";

const EvalCreateSchema = z.object({
  awb: z.string().min(1),
  tms_api_key: z.string().min(1),
});

export async function POST(req: NextRequest) {
  if (process.env.ENABLE_EVAL_HOOKS !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "DATABASE_URL is missing." },
      { status: 503 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = EvalCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { awb, tms_api_key } = parsed.data;
  const client = new TmsClient({ apiKey: tms_api_key });

  try {
    let ndr: TmsNdrEvent | null = await client.getNdrByAwb(awb);
    if (!ndr) {
      const shipment = await client.getShipment(awb);
      ndr = {
        ndr_id: `NDR_${awb}`,
        awb: shipment.awb,
        brand: shipment.brand,
        reason_code: shipment.reason_code || "CUSTOMER_NOT_REACHABLE",
        payment_mode: shipment.payment_mode,
        cod_amount: shipment.cod_amount,
        status: shipment.status,
        address: shipment.address,
        customer: { preferred_language: "en" },
      };
    }

    const { conversation } = await getOrCreateActiveConversationForNdr(ndr, {
      tmsApiKey: tms_api_key,
    });

    const firstAgentMsgs = conversation.messages
      .filter((m) => m.sender === "agent")
      .slice(0, 1)
      .map((m) => ({ text: m.text }));

    return NextResponse.json({
      conversation_id: conversation.id,
      messages: firstAgentMsgs,
    });
  } catch (err) {
    if (err instanceof TmsHttpError && err.status === 404) {
      return NextResponse.json({ error: "AWB not found in TMS" }, { status: 404 });
    }
    const message = err instanceof Error ? err.message : "Failed to initialize eval conversation";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
