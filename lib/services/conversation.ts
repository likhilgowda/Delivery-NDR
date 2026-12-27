import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { decryptTmsKey, encryptTmsKey, hashTmsKey } from "@/lib/crypto";
import { maskCustomerName } from "@/lib/agent/pii";
import { detectLanguageFromText, normalizeLanguage } from "@/lib/agent/language";
import {
  buildOpeningMessage,
  ConversationContext,
  ConversationState,
  processCustomerTurn,
} from "@/lib/agent/state-machine";
import { renderTemplate } from "@/lib/agent/templates";
import { TmsClient } from "@/lib/tms/client";
import { TmsNdrEvent } from "@/lib/tms/types";
import {
  executeIdempotentWriteback,
  WritebackAction,
} from "@/lib/tms/writeback";
import { SupportedLanguage } from "@/lib/config/brands";
import {
  buildVoiceScript,
  dispatchOutboundVoiceCall,
  mapVoiceInputToCustomerMessage,
} from "@/lib/voice/outbound";

function isTerminalState(state: string): boolean {
  return (
    state === "RESOLVED" ||
    state === "RTO_CONFIRMED" ||
    state === "OPTED_OUT" ||
    state === "CLOSED_ABUSE"
  );
}

export function sanitizeRawNdrForStorage(ndr: TmsNdrEvent): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(ndr)) as Record<string, unknown>;
  if (clone.customer && typeof clone.customer === "object") {
    const c = clone.customer as Record<string, unknown>;
    if (typeof c.name === "string") c.name = maskCustomerName(c.name);
    if (typeof c.phone === "string") {
      const digits = c.phone.replace(/\D/g, "");
      c.phone = digits.length >= 4 ? `******${digits.slice(-4)}` : "****";
    }
  }
  return clone;
}

export async function upsertShipmentFromNdr(ndr: TmsNdrEvent) {
  const lang = normalizeLanguage(ndr.customer?.preferred_language);
  const maskedName = maskCustomerName(ndr.customer?.name);
  const safeRaw = sanitizeRawNdrForStorage(ndr);

  return db.shipment.upsert({
    where: { awb: ndr.awb },
    create: {
      awb: ndr.awb,
      ndrId: ndr.ndr_id || null,
      reasonCode: ndr.reason_code || "UNKNOWN",
      language: lang,
      brandName: ndr.brand || null,
      customerNameMasked: maskedName,
      city: ndr.address?.city || null,
      pincode: ndr.address?.pincode || null,
      codAmount: typeof ndr.cod_amount === "number" ? ndr.cod_amount : null,
      status: ndr.status || "NDR",
      rawJson: safeRaw as Prisma.InputJsonValue,
    },
    update: {
      ndrId: ndr.ndr_id || undefined,
      reasonCode: ndr.reason_code || undefined,
      brandName: ndr.brand ?? undefined,
      customerNameMasked: maskedName ?? undefined,
      city: ndr.address?.city ?? undefined,
      pincode: ndr.address?.pincode ?? undefined,
      codAmount: typeof ndr.cod_amount === "number" ? ndr.cod_amount : undefined,
      status: ndr.status || undefined,
      rawJson: safeRaw as Prisma.InputJsonValue,
    },
  });
}

export async function getOrCreateActiveConversationForNdr(
  ndr: TmsNdrEvent,
  options?: { tmsApiKey?: string }
) {
  const shipment = await upsertShipmentFromNdr(ndr);

  const existing = await db.conversation.findFirst({
    where: { awb: ndr.awb, isActive: true },
    include: {
      shipment: true,
      messages: { orderBy: { createdAt: "asc" } },
    },
  });

  const keyHash = options?.tmsApiKey ? hashTmsKey(options.tmsApiKey) : null;
  const encryptedKey = options?.tmsApiKey
    ? encryptTmsKey(options.tmsApiKey)
    : null;

  if (existing) {
    if (encryptedKey && existing.tmsKeyHash !== keyHash) {
      await db.conversation.update({
        where: { id: existing.id },
        data: {
          tmsKeyHash: keyHash,
          encryptedTmsKey: encryptedKey,
        },
      });
    }
    return { conversation: existing, shipment, created: false };
  }

  const opening = buildOpeningMessage({
    reasonCode: ndr.reason_code,
    courierRemark: ndr.courier_remark,
    language: ndr.customer?.preferred_language,
    awb: ndr.awb,
    brandName: ndr.brand,
  });

  try {
    const conversation = await db.conversation.create({
      data: {
        shipmentId: shipment.id,
        awb: ndr.awb,
        status: opening.initialState,
        state: opening.initialState,
        language: opening.language,
        isActive: true,
        tmsKeyHash: keyHash,
        encryptedTmsKey: encryptedKey,
        contextJson: {} as Prisma.InputJsonValue,
        messages: {
          create: {
            sender: "agent",
            text: opening.text,
            language: opening.language,
          },
        },
        timelineEvents: {
          create: {
            shipmentId: shipment.id,
            type: "CONVERSATION_STARTED",
            title: `Opening NDR message sent (${opening.language})`,
            metadataJson: {
              reasonCode: ndr.reason_code,
              language: opening.language,
            } as Prisma.InputJsonValue,
          },
        },
      },
      include: {
        shipment: true,
        messages: { orderBy: { createdAt: "asc" } },
      },
    });
    return { conversation, shipment, created: true };
  } catch {
    // Concurrent creation fallback
    const raceWinner = await db.conversation.findFirst({
      where: { awb: ndr.awb, isActive: true },
      include: {
        shipment: true,
        messages: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!raceWinner) {
      throw new Error(`Failed to create or fetch conversation for AWB ${ndr.awb}`);
    }
    return { conversation: raceWinner, shipment, created: false };
  }
}

export async function bulkSyncNdrs(
  ndrs: TmsNdrEvent[],
  options?: { createConversations?: boolean }
) {
  const createConversations = options?.createConversations ?? true;
  if (ndrs.length === 0) {
    return {
      shipmentsCreated: 0,
      shipmentsExisting: 0,
      conversationsCreated: 0,
      conversationsExisting: 0,
    };
  }

  // Deduplicate input by AWB
  const uniqueMap = new Map<string, TmsNdrEvent>();
  for (const n of ndrs) {
    if (n.awb && !uniqueMap.has(n.awb)) uniqueMap.set(n.awb, n);
  }
  const uniqueNdrs = [...uniqueMap.values()];
  const awbs = uniqueNdrs.map((n) => n.awb);

  const [existingShipments, existingConvs] = await Promise.all([
    db.shipment.findMany({
      where: { awb: { in: awbs } },
      select: { id: true, awb: true },
    }),
    createConversations
      ? db.conversation.findMany({
          where: { awb: { in: awbs }, isActive: true },
          select: { id: true, awb: true },
        })
      : Promise.resolve([]),
  ]);

  const shipmentIdByAwb = new Map<string, string>(
    existingShipments.map((s) => [s.awb, s.id])
  );
  const existingConvAwbs = new Set(existingConvs.map((c) => c.awb));

  const newShipmentsData: Prisma.ShipmentCreateManyInput[] = [];
  for (const ndr of uniqueNdrs) {
    if (shipmentIdByAwb.has(ndr.awb)) continue;
    const id = crypto.randomUUID();
    shipmentIdByAwb.set(ndr.awb, id);
    newShipmentsData.push({
      id,
      awb: ndr.awb,
      ndrId: ndr.ndr_id || null,
      reasonCode: ndr.reason_code || "UNKNOWN",
      language: normalizeLanguage(ndr.customer?.preferred_language),
      brandName: ndr.brand || null,
      customerNameMasked: maskCustomerName(ndr.customer?.name),
      city: ndr.address?.city || null,
      pincode: ndr.address?.pincode || null,
      codAmount: typeof ndr.cod_amount === "number" ? ndr.cod_amount : null,
      status: ndr.status || "NDR",
      rawJson: sanitizeRawNdrForStorage(ndr) as Prisma.InputJsonValue,
    });
  }

  if (newShipmentsData.length > 0) {
    await db.shipment.createMany({
      data: newShipmentsData,
      skipDuplicates: true,
    });
  }

  let conversationsCreated = 0;
  let conversationsExisting = existingConvAwbs.size;

  if (createConversations) {
    const convRows: Prisma.ConversationCreateManyInput[] = [];
    const msgRows: Prisma.MessageCreateManyInput[] = [];
    const timelineRows: Prisma.TimelineEventCreateManyInput[] = [];

    for (const ndr of uniqueNdrs) {
      if (existingConvAwbs.has(ndr.awb)) continue;
      const shipmentId = shipmentIdByAwb.get(ndr.awb);
      if (!shipmentId) continue;

      const convId = crypto.randomUUID();
      const opening = buildOpeningMessage({
        reasonCode: ndr.reason_code,
        courierRemark: ndr.courier_remark,
        language: ndr.customer?.preferred_language,
        awb: ndr.awb,
        brandName: ndr.brand,
      });

      convRows.push({
        id: convId,
        shipmentId,
        awb: ndr.awb,
        status: opening.initialState,
        state: opening.initialState,
        language: opening.language,
        isActive: true,
        contextJson: {} as Prisma.InputJsonValue,
      });

      msgRows.push({
        conversationId: convId,
        sender: "agent",
        text: opening.text,
        language: opening.language,
      });

      timelineRows.push({
        shipmentId,
        conversationId: convId,
        type: "CONVERSATION_STARTED",
        title: `Opening NDR message sent (${opening.language})`,
        metadataJson: {
          reasonCode: ndr.reason_code,
          language: opening.language,
        } as Prisma.InputJsonValue,
      });
    }

    if (convRows.length > 0) {
      const created = await db.conversation.createMany({
        data: convRows,
        skipDuplicates: true,
      });
      conversationsCreated = created.count;
      await Promise.all([
        db.message.createMany({ data: msgRows }),
        db.timelineEvent.createMany({ data: timelineRows }),
      ]);
    }
  }

  return {
    shipmentsCreated: newShipmentsData.length,
    shipmentsExisting: existingShipments.length,
    conversationsCreated,
    conversationsExisting,
  };
}

export async function pollTmsAndSync(tmsApiKey?: string) {
  const key = tmsApiKey || process.env.TMS_API_KEY;
  if (!key) {
    throw new Error("TMS_API_KEY is missing. Configure TMS_API_KEY in .env.local.");
  }

  const client = new TmsClient({ apiKey: key });
  const openNdrs = await client.listAllOpenNdrs();
  const synced = await bulkSyncNdrs(openNdrs, { createConversations: true });

  return {
    fetched: openNdrs.length,
    shipmentsUpserted: synced.shipmentsCreated + synced.shipmentsExisting,
    conversationsCreated: synced.conversationsCreated,
    conversationsExisting: synced.conversationsExisting,
  };
}

export async function processConversationCustomerMessage(
  conversationId: string,
  text: string
) {
  const conv = await db.conversation.findUnique({
    where: { id: conversationId },
    include: {
      shipment: true,
    },
  });

  if (!conv) {
    return null;
  }

  const currentLang = normalizeLanguage(conv.language);
  const detectedLang = detectLanguageFromText(text, currentLang);

  const customerMsg = await db.message.create({
    data: {
      conversationId: conv.id,
      sender: "customer",
      text,
      language: detectedLang,
    },
  });

  const tmsApiKey = conv.encryptedTmsKey
    ? decryptTmsKey(conv.encryptedTmsKey)
    : process.env.TMS_API_KEY;

  const rawJson = (conv.shipment.rawJson || {}) as Record<string, unknown>;
  const courierRemark =
    typeof rawJson.courier_remark === "string" ? rawJson.courier_remark : null;

  const result = await processCustomerTurn({
    shipmentId: conv.shipmentId,
    conversationId: conv.id,
    awb: conv.awb,
    reasonCode: conv.shipment.reasonCode,
    courierRemark,
    brandName: conv.shipment.brandName,
    shipmentCity: conv.shipment.city,
    currentState: conv.state as ConversationState,
    currentLanguage: currentLang,
    optedOut: conv.optedOut,
    humanTakeover: conv.humanTakeover,
    context: (conv.contextJson || {}) as ConversationContext,
    customerMessage: text,
    tmsApiKey,
  });

  const resolvedAtUpdate =
    !conv.resolvedAt && isTerminalState(result.nextState) ? new Date() : conv.resolvedAt;

  const [updatedConv, , agentMsg] = await Promise.all([
    db.conversation.update({
      where: { id: conv.id },
      data: {
        state: result.nextState,
        status: result.nextStatus,
        language: result.nextLanguage,
        outcome: result.outcome ?? conv.outcome,
        optedOut: result.optedOut,
        humanTakeover: result.humanTakeover,
        resolvedAt: resolvedAtUpdate,
        contextJson: result.nextContext as unknown as Prisma.InputJsonValue,
      },
    }),
    result.outcome
      ? db.shipment.update({
          where: { id: conv.shipmentId },
          data: { status: result.outcome },
        })
      : Promise.resolve(null),
    result.reply
      ? db.message.create({
          data: {
            conversationId: conv.id,
            sender: "agent",
            text: result.reply,
            language: result.nextLanguage,
          },
        })
      : Promise.resolve(null),
    result.timelineEvents.length > 0
      ? db.timelineEvent.createMany({
          data: result.timelineEvents.map((ev) => ({
            shipmentId: conv.shipmentId,
            conversationId: conv.id,
            type: ev.type,
            title: ev.title,
            metadataJson: (ev.metadataJson ?? {}) as Prisma.InputJsonValue,
          })),
        })
      : Promise.resolve(null),
  ]);

  return {
    conversation: updatedConv,
    customerMessage: customerMsg,
    agentMessage: agentMsg,
    turnResult: result,
  };
}

export async function performManualAction(params: {
  conversationId: string;
  action: WritebackAction;
  payload: Record<string, unknown>;
}) {
  const conv = await db.conversation.findUnique({
    where: { id: params.conversationId },
    include: { shipment: true },
  });
  if (!conv) return null;

  const tmsApiKey = conv.encryptedTmsKey
    ? decryptTmsKey(conv.encryptedTmsKey)
    : process.env.TMS_API_KEY;

  const wb = await executeIdempotentWriteback({
    shipmentId: conv.shipmentId,
    conversationId: conv.id,
    awb: conv.awb,
    action: params.action,
    payload: params.payload,
    tmsApiKey,
  });

  let nextState: ConversationState = conv.state as ConversationState;
  let outcome = conv.outcome;
  let optedOut = conv.optedOut;

  if (wb.status === "CONFIRMED") {
    if (params.action === "reattempt") {
      nextState = "RESOLVED";
      outcome = "REATTEMPT_SCHEDULED";
    } else if (params.action === "address_update") {
      nextState = "RESOLVED";
      outcome = "ADDRESS_UPDATED";
    } else if (params.action === "prepaid") {
      nextState = "RESOLVED";
      outcome = "PREPAID_SWITCHED";
    } else if (params.action === "rto") {
      nextState = "RTO_CONFIRMED";
      outcome = "RTO_CONFIRMED";
    } else if (params.action === "opt_out") {
      nextState = "OPTED_OUT";
      outcome = "OPTED_OUT";
      optedOut = true;
    }

    await db.conversation.update({
      where: { id: conv.id },
      data: {
        state: nextState,
        status: nextState,
        outcome,
        optedOut,
        resolvedAt: conv.resolvedAt ?? new Date(),
      },
    });

    if (outcome) {
      await db.shipment.update({
        where: { id: conv.shipmentId },
        data: { status: outcome },
      });
    }
  }

  return wb;
}

export async function runRemindersJob(now = new Date()) {
  const delayMinutes = Number(process.env.REMINDER_DELAY_MINUTES ?? 120);
  const cutoff = new Date(now.getTime() - delayMinutes * 60_000);

  const candidates = await db.conversation.findMany({
    where: {
      optedOut: false,
      humanTakeover: false,
      reminderSentAt: null,
      resolvedAt: null,
      state: {
        notIn: [
          "RESOLVED",
          "RTO_CONFIRMED",
          "OPTED_OUT",
          "CLOSED_ABUSE",
          "AWAITING_HUMAN",
        ],
      },
      createdAt: { lte: cutoff },
      messages: {
        none: { sender: "customer" },
      },
    },
    include: { shipment: true },
  });

  let remindersSent = 0;

  for (const conv of candidates) {
    // Atomic claim so duplicate cron runs never send two reminders
    const claim = await db.conversation.updateMany({
      where: {
        id: conv.id,
        reminderSentAt: null,
        optedOut: false,
      },
      data: {
        reminderSentAt: now,
        state: "AWAITING_HUMAN",
        status: "AWAITING_HUMAN",
        humanTakeover: true,
      },
    });

    if (claim.count === 0) continue;

    const lang = normalizeLanguage(conv.language) as SupportedLanguage;
    const reminderText = renderTemplate("reminder", lang, {
      awb: conv.awb,
      brand: conv.shipment.brandName || "your brand",
    });

    await db.message.create({
      data: {
        conversationId: conv.id,
        sender: "agent",
        text: reminderText,
        language: lang,
      },
    });

    await db.timelineEvent.create({
      data: {
        shipmentId: conv.shipmentId,
        conversationId: conv.id,
        type: "REMINDER_SENT",
        title: "Sent single no-reply reminder and handed over to human ops",
      },
    });

    remindersSent++;
  }

  return {
    checked: candidates.length,
    remindersSent,
    delayMinutes,
  };
}

export async function triggerOutboundVoiceCall(params: {
  conversationId: string;
  dtmfDigit?: string;
  speechText?: string;
  forceManual?: boolean;
}) {
  const conv = await db.conversation.findUnique({
    where: { id: params.conversationId },
    include: { shipment: true },
  });
  if (!conv) return null;

  if (conv.optedOut || conv.state === "OPTED_OUT") {
    return {
      blocked: true as const,
      reason: "Customer opted out (STOP). Outbound voice call blocked.",
    };
  }

  if (
    conv.state === "RESOLVED" ||
    conv.state === "RTO_CONFIRMED" ||
    conv.state === "CLOSED_ABUSE"
  ) {
    return {
      blocked: true as const,
      reason: `Conversation is already ${conv.state}.`,
    };
  }

  const now = new Date();
  if (!params.forceManual) {
    const claim = await db.conversation.updateMany({
      where: {
        id: conv.id,
        voiceCallSentAt: null,
        optedOut: false,
      },
      data: {
        voiceCallSentAt: now,
        voiceCallStatus: "INITIATED",
      },
    });
    if (claim.count === 0) {
      return {
        blocked: true as const,
        reason: "Outbound voice call already sent for this conversation.",
      };
    }
  } else {
    await db.conversation.update({
      where: { id: conv.id },
      data: {
        voiceCallSentAt: conv.voiceCallSentAt ?? now,
        voiceCallStatus: "INITIATED",
      },
    });
  }

  const lang = normalizeLanguage(conv.language) as SupportedLanguage;
  const scriptText = buildVoiceScript({
    awb: conv.awb,
    brand: conv.shipment.brandName,
    reasonCode: conv.shipment.reasonCode,
    language: lang,
  });

  const dispatch = await dispatchOutboundVoiceCall({
    toPhone: null,
    scriptText,
    language: lang,
    conversationId: conv.id,
  });

  const voiceCall = await db.voiceCall.create({
    data: {
      conversationId: conv.id,
      awb: conv.awb,
      provider: dispatch.provider,
      language: lang,
      status: dispatch.status,
      scriptText,
      externalCallSid: dispatch.externalCallSid,
    },
  });

  await Promise.all([
    db.message.create({
      data: {
        conversationId: conv.id,
        sender: "system",
        text: `Outbound voice call (${dispatch.provider}) initiated in ${lang}.`,
        language: lang,
      },
    }),
    db.timelineEvent.create({
      data: {
        shipmentId: conv.shipmentId,
        conversationId: conv.id,
        type: "VOICE_CALL_INITIATED",
        title: `Outbound voice call initiated via ${dispatch.provider} (${lang})`,
        metadataJson: {
          voiceCallId: voiceCall.id,
          provider: dispatch.provider,
        } as Prisma.InputJsonValue,
      },
    }),
  ]);

  const mappedText = mapVoiceInputToCustomerMessage({
    dtmfDigit: params.dtmfDigit,
    speechText: params.speechText,
    language: lang,
  });

  if (!mappedText) {
    return {
      blocked: false as const,
      voiceCall,
      provider: dispatch.provider,
      scriptText,
      resolved: false,
    };
  }

  // Allow voice IVR input to resolve no-reply conversations even if reminder previously set humanTakeover
  if (conv.humanTakeover) {
    await db.conversation.update({
      where: { id: conv.id },
      data: { humanTakeover: false },
    });
  }

  const turnRes = await processConversationCustomerMessage(conv.id, mappedText);
  const finalStatus = turnRes?.turnResult.outcome ? "COMPLETED" : "COMPLETED";

  const updatedVoiceCall = await db.voiceCall.update({
    where: { id: voiceCall.id },
    data: {
      status: finalStatus,
      dtmfOrSpeechInput: params.dtmfDigit
        ? `DTMF:${params.dtmfDigit}`
        : params.speechText || mappedText,
      outcome: turnRes?.turnResult.outcome || turnRes?.conversation.state || null,
      durationSec: 26,
    },
  });

  await Promise.all([
    db.conversation.update({
      where: { id: conv.id },
      data: { voiceCallStatus: finalStatus },
    }),
    db.timelineEvent.create({
      data: {
        shipmentId: conv.shipmentId,
        conversationId: conv.id,
        type: "VOICE_CALL_COMPLETED",
        title: `Voice call captured "${mappedText}" -> ${
          turnRes?.turnResult.outcome || turnRes?.conversation.state || "processed"
        }`,
      },
    }),
  ]);

  return {
    blocked: false as const,
    voiceCall: updatedVoiceCall,
    provider: dispatch.provider,
    scriptText,
    resolved: Boolean(turnRes?.turnResult.outcome),
    agentReply: turnRes?.agentMessage?.text || null,
    outcome: turnRes?.turnResult.outcome || null,
  };
}

export async function runNoReplyVoiceCallsJob() {
  const candidates = await db.conversation.findMany({
    where: {
      optedOut: false,
      reminderSentAt: { not: null },
      voiceCallSentAt: null,
      resolvedAt: null,
      state: {
        notIn: ["RESOLVED", "RTO_CONFIRMED", "OPTED_OUT", "CLOSED_ABUSE"],
      },
      messages: {
        none: { sender: "customer" },
      },
    },
    include: { shipment: true },
  });

  let callsInitiated = 0;
  for (const conv of candidates) {
    const res = await triggerOutboundVoiceCall({
      conversationId: conv.id,
      forceManual: false,
    });
    if (res && !("blocked" in res && res.blocked)) {
      callsInitiated++;
    }
  }

  return {
    checked: candidates.length,
    callsInitiated,
  };
}
