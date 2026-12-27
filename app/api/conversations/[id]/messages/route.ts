import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { processConversationCustomerMessage } from "@/lib/services/conversation";

const MessageSchema = z.object({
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
  const parsed = MessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid message", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const res = await processConversationCustomerMessage(
      context.params.id,
      parsed.data.text
    );
    if (!res) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      customerMessage: res.customerMessage,
      agentMessage: res.agentMessage,
      conversation: {
        id: res.conversation.id,
        status: res.conversation.status,
        state: res.conversation.state,
        language: res.conversation.language,
        outcome: res.conversation.outcome,
        humanTakeover: res.conversation.humanTakeover,
        optedOut: res.conversation.optedOut,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send message";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
