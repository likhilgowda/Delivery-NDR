import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, isDatabaseConfigured } from "@/lib/db";

const HumanMsgSchema = z.object({
  text: z.string().min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is missing." }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = HumanMsgSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  }

  const conv = await db.conversation.findUnique({
    where: { id: context.params.id },
  });
  if (!conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }
  if (conv.optedOut) {
    return NextResponse.json(
      { error: "Customer has opted out (STOP). Cannot send messages." },
      { status: 400 }
    );
  }

  const msg = await db.message.create({
    data: {
      conversationId: conv.id,
      sender: "human",
      text: parsed.data.text,
      language: conv.language,
    },
  });

  await db.conversation.update({
    where: { id: conv.id },
    data: { humanTakeover: true },
  });

  await db.timelineEvent.create({
    data: {
      shipmentId: conv.shipmentId,
      conversationId: conv.id,
      type: "HUMAN_MESSAGE_SENT",
      title: "Ops specialist sent a manual message",
    },
  });

  return NextResponse.json({ ok: true, message: msg });
}
