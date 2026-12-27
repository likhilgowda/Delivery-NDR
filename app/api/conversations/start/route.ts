import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, isDatabaseConfigured } from "@/lib/db";
import { getOrCreateActiveConversationForNdr } from "@/lib/services/conversation";
import { TmsNdrEvent } from "@/lib/tms/types";

const StartSchema = z.object({
  awb: z.string().min(1),
});

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is missing." }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = StartSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid awb" }, { status: 400 });
  }

  const shipment = await db.shipment.findUnique({
    where: { awb: parsed.data.awb },
  });
  if (!shipment) {
    return NextResponse.json({ error: "Shipment not found" }, { status: 404 });
  }

  const raw = (shipment.rawJson || {}) as Partial<TmsNdrEvent>;
  const ndr: TmsNdrEvent = {
    ndr_id: shipment.ndrId || raw.ndr_id || `NDR_${shipment.awb}`,
    awb: shipment.awb,
    brand: shipment.brandName,
    reason_code: shipment.reasonCode,
    courier_remark: raw.courier_remark ?? null,
    payment_mode: raw.payment_mode ?? "COD",
    cod_amount: shipment.codAmount,
    status: shipment.status,
    customer: {
      name: shipment.customerNameMasked,
      preferred_language: shipment.language,
    },
    address: {
      line1: raw.address?.line1 ?? null,
      city: shipment.city,
      pincode: shipment.pincode,
    },
  };

  const { conversation } = await getOrCreateActiveConversationForNdr(ndr);
  return NextResponse.json({ ok: true, conversationId: conversation.id });
}
