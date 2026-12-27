import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { validateReattemptDate } from "@/lib/agent/date-slot";
import { performManualAction } from "@/lib/services/conversation";

const ManualActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reattempt"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot: z.enum(["morning", "afternoon", "evening"]),
    note: z.string().optional().default("Scheduled by ops specialist"),
  }),
  z.object({
    action: z.literal("address_update"),
    line1: z.string().min(3),
    landmark: z.string().optional().default(""),
    city: z.string().min(2),
    pincode: z.string().regex(/^[1-9]\d{5}$/),
  }),
  z.object({
    action: z.literal("prepaid"),
  }),
  z.object({
    action: z.literal("rto"),
    reason: z.string().min(1).default("customer_refused"),
  }),
  z.object({
    action: z.literal("opt_out"),
  }),
]);

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is missing." }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = ManualActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid manual action payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.action === "reattempt") {
    const check = validateReattemptDate(data.date);
    if (!check.valid) {
      return NextResponse.json(
        { error: `Invalid reattempt date (${check.reason}). Must be today..+3 days IST, not Sunday.` },
        { status: 400 }
      );
    }
  }

  let payload: Record<string, unknown> = {};
  if (data.action === "reattempt") {
    payload = { date: data.date, slot: data.slot, note: data.note };
  } else if (data.action === "address_update") {
    payload = {
      line1: data.line1,
      landmark: data.landmark,
      city: data.city,
      pincode: data.pincode,
    };
  } else if (data.action === "prepaid") {
    payload = { mode: "prepaid" };
  } else if (data.action === "rto") {
    payload = { reason: data.reason };
  }

  try {
    const result = await performManualAction({
      conversationId: context.params.id,
      action: data.action,
      payload,
    });
    if (!result) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: result.status === "CONFIRMED", result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Manual action failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
