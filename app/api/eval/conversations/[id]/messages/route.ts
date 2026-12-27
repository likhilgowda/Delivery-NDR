import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { processConversationCustomerMessage } from "@/lib/services/conversation";

const EvalMessageSchema = z.object({
  text: z.string().min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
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
  const parsed = EvalMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const result = await processConversationCustomerMessage(
      context.params.id,
      parsed.data.text
    );

    if (!result) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const messages = result.agentMessage ? [{ text: result.agentMessage.text }] : [];
    return NextResponse.json({ messages });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process message";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
