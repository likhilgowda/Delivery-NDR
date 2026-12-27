import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, isDatabaseConfigured } from "@/lib/db";

const TakeoverSchema = z.object({
  humanTakeover: z.boolean(),
});

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is missing." }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = TakeoverSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const conv = await db.conversation.findUnique({
    where: { id: context.params.id },
  });
  if (!conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  const updated = await db.conversation.update({
    where: { id: conv.id },
    data: {
      humanTakeover: parsed.data.humanTakeover,
      state: parsed.data.humanTakeover ? "AWAITING_HUMAN" : conv.state,
      status: parsed.data.humanTakeover ? "AWAITING_HUMAN" : conv.status,
    },
  });

  await db.timelineEvent.create({
    data: {
      shipmentId: conv.shipmentId,
      conversationId: conv.id,
      type: parsed.data.humanTakeover ? "HUMAN_TAKEOVER_ON" : "HUMAN_TAKEOVER_OFF",
      title: parsed.data.humanTakeover
        ? "Human agent took over conversation"
        : "Returned conversation to AI agent",
    },
  });

  return NextResponse.json({
    ok: true,
    humanTakeover: updated.humanTakeover,
    state: updated.state,
  });
}
