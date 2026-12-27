import { NextRequest, NextResponse } from "next/server";
import { db, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "DATABASE_URL is missing." },
      { status: 503 }
    );
  }

  const conv = await db.conversation.findUnique({
    where: { id: context.params.id },
    include: {
      shipment: {
        select: {
          id: true,
          awb: true,
          ndrId: true,
          reasonCode: true,
          language: true,
          brandName: true,
          customerNameMasked: true,
          city: true,
          pincode: true,
          codAmount: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      messages: {
        orderBy: { createdAt: "asc" },
      },
      timelineEvents: {
        orderBy: { createdAt: "asc" },
      },
      writebackAttempts: {
        orderBy: { createdAt: "desc" },
      },
      voiceCalls: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  return NextResponse.json({
    conversation: {
      id: conv.id,
      awb: conv.awb,
      status: conv.status,
      state: conv.state,
      language: conv.language,
      outcome: conv.outcome,
      humanTakeover: conv.humanTakeover,
      optedOut: conv.optedOut,
      reminderSentAt: conv.reminderSentAt,
      voiceCallSentAt: conv.voiceCallSentAt,
      voiceCallStatus: conv.voiceCallStatus,
      resolvedAt: conv.resolvedAt,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      shipment: conv.shipment,
      messages: conv.messages,
      timelineEvents: conv.timelineEvents,
      voiceCalls: conv.voiceCalls,
      writebackAttempts: conv.writebackAttempts.map((w) => ({
        id: w.id,
        action: w.action,
        status: w.status,
        idempotencyKeyShort: w.idempotencyKey.slice(0, 12),
        payloadJson: w.payloadJson,
        attempts: w.attempts,
        error: w.error,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })),
    },
  });
}
