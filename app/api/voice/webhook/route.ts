import { NextRequest, NextResponse } from "next/server";
import { db, isDatabaseConfigured } from "@/lib/db";
import { normalizeLanguage } from "@/lib/agent/language";
import {
  buildTwimlReplyXml,
  mapVoiceInputToCustomerMessage,
} from "@/lib/voice/outbound";
import { processConversationCustomerMessage } from "@/lib/services/conversation";

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return new NextResponse(
      buildTwimlReplyXml("System database unavailable. Goodbye.", "en"),
      { status: 503, headers: { "Content-Type": "text/xml" } }
    );
  }

  const { searchParams } = new URL(req.url);
  let conversationId = searchParams.get("conversationId") || "";
  let digits = "";
  let speechResult = "";

  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    conversationId = String(body.conversationId || conversationId);
    digits = String(body.Digits || body.digits || "");
    speechResult = String(body.SpeechResult || body.speechResult || "");
  } else {
    const formData = await req.formData().catch(() => null);
    if (formData) {
      conversationId = String(formData.get("conversationId") || conversationId);
      digits = String(formData.get("Digits") || "");
      speechResult = String(formData.get("SpeechResult") || "");
    }
  }

  if (!conversationId) {
    return new NextResponse(
      buildTwimlReplyXml("Missing conversation reference. Goodbye.", "en"),
      { status: 400, headers: { "Content-Type": "text/xml" } }
    );
  }

  const conv = await db.conversation.findUnique({
    where: { id: conversationId },
  });
  if (!conv) {
    return new NextResponse(
      buildTwimlReplyXml("Order conversation not found. Goodbye.", "en"),
      { status: 404, headers: { "Content-Type": "text/xml" } }
    );
  }

  const lang = normalizeLanguage(conv.language);
  if (conv.optedOut) {
    return new NextResponse(
      buildTwimlReplyXml("You have already opted out. Goodbye.", lang),
      { status: 200, headers: { "Content-Type": "text/xml" } }
    );
  }

  const mappedText = mapVoiceInputToCustomerMessage({
    dtmfDigit: digits,
    speechText: speechResult,
    language: lang,
  });

  if (!mappedText) {
    await db.conversation.update({
      where: { id: conv.id },
      data: { voiceCallStatus: "NO_ANSWER" },
    });
    return new NextResponse(
      buildTwimlReplyXml(
        "We could not hear your preference. Our support team will follow up. Goodbye.",
        lang
      ),
      { status: 200, headers: { "Content-Type": "text/xml" } }
    );
  }

  const res = await processConversationCustomerMessage(conv.id, mappedText);

  await db.conversation.update({
    where: { id: conv.id },
    data: { voiceCallStatus: "COMPLETED" },
  });

  await db.timelineEvent.create({
    data: {
      shipmentId: conv.shipmentId,
      conversationId: conv.id,
      type: "VOICE_CALL_COMPLETED",
      title: `Voice call resolved via ${digits ? `DTMF ${digits}` : "speech"}`,
    },
  });

  const replyText =
    res?.agentMessage?.text ||
    "Thank you. Your delivery preference has been recorded. Goodbye.";

  return new NextResponse(buildTwimlReplyXml(replyText, lang), {
    status: 200,
    headers: { "Content-Type": "text/xml" },
  });
}
