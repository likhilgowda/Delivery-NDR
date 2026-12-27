import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDatabaseConfigured } from "@/lib/db";
import { triggerOutboundVoiceCall } from "@/lib/services/conversation";

const VoiceCallSchema = z.object({
  dtmfDigit: z.string().optional(),
  speechText: z.string().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is missing." }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = VoiceCallSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid voice call payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const result = await triggerOutboundVoiceCall({
      conversationId: context.params.id,
      dtmfDigit: parsed.data.dtmfDigit,
      speechText: parsed.data.speechText,
      forceManual: true,
    });

    if (!result) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }
    if ("blocked" in result && result.blocked) {
      return NextResponse.json({ error: result.reason }, { status: 400 });
    }

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to trigger voice call";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
