import { isActionAllowedForBrand, SupportedLanguage } from "@/lib/config/brands";
import {
  getNearestValidOptions,
  resolveCandidateDate,
  Slot,
} from "./date-slot";
import { extractCustomerIntent, GroqUsageMetrics } from "./extract";
import { fallbackExtract } from "./fallback-extract";
import { detectLanguageFromText, normalizeLanguage } from "./language";
import { checkDiscountOrRefundDemand, isAbuseMessage, isStopOptOut } from "./policy";
import { renderTemplate, TemplateKey } from "./templates";
import { TmsClient } from "@/lib/tms/client";
import {
  executeIdempotentWriteback,
  ExecuteWritebackResult,
  WritebackAction,
  WritebackStore,
} from "@/lib/tms/writeback";

export type ConversationState =
  | "OPEN"
  | "AWAITING_SLOT"
  | "AWAITING_DATE"
  | "AWAITING_ADDRESS"
  | "AWAITING_NOT_ORDERED_CONFIRM"
  | "AWAITING_HUMAN"
  | "RESOLVED"
  | "RTO_CONFIRMED"
  | "OPTED_OUT"
  | "CLOSED_ABUSE";

export interface ConversationContext {
  pendingDate?: string | null;
  pendingSlot?: Slot | null;
  pendingAddress?: {
    line1?: string | null;
    landmark?: string | null;
    city?: string | null;
    pincode?: string | null;
  };
  notOrderedAsked?: boolean;
  unclearCount?: number;
  lastWriteAction?: WritebackAction | null;
  lastWritePayload?: Record<string, unknown> | null;
  lastWriteIdempotencyKey?: string | null;
}

export interface AgentTurnInput {
  shipmentId: string;
  conversationId: string;
  awb: string;
  reasonCode: string;
  courierRemark?: string | null;
  brandName?: string | null;
  shipmentCity?: string | null;
  currentState: ConversationState;
  currentLanguage: SupportedLanguage;
  optedOut: boolean;
  humanTakeover: boolean;
  context: ConversationContext;
  customerMessage: string;
  tmsApiKey?: string;
  dryRun?: boolean;
  baseDate?: Date;
}

export interface AgentTurnOutput {
  reply: string | null;
  nextState: ConversationState;
  nextStatus: string;
  nextLanguage: SupportedLanguage;
  outcome: string | null;
  optedOut: boolean;
  humanTakeover: boolean;
  nextContext: ConversationContext;
  writeback?: ExecuteWritebackResult;
  intendedAction?: {
    action: WritebackAction | "redirect" | "no_promise" | "close_politely" | "human_handover";
    payload?: Record<string, unknown>;
  };
  usage: GroqUsageMetrics;
  timelineEvents: Array<{
    type: string;
    title: string;
    metadataJson?: Record<string, unknown>;
  }>;
}

export interface AgentDeps {
  tmsClient?: Pick<
    TmsClient,
    | "checkPincode"
    | "scheduleReattempt"
    | "updateAddress"
    | "switchToPrepaid"
    | "confirmRto"
    | "optOut"
    | "getShipment"
  >;
  writebackStore?: WritebackStore;
  fetchFn?: typeof fetch;
}

export function getOpeningTemplateKey(
  reasonCode: string,
  courierRemark?: string | null
): TemplateKey {
  const code = (reasonCode || "").toUpperCase();
  const remark = (courierRemark || "").toLowerCase();

  if (code === "CUSTOMER_NOT_REACHABLE") return "opening_unreachable";
  if (
    code === "CUSTOMER_UNAVAILABLE" ||
    code === "CUSTOMER_NOT_AT_HOME" ||
    code === "FUTURE_DELIVERY_REQUESTED"
  ) {
    return "opening_unavailable";
  }
  if (
    code === "ADDRESS_ISSUE" ||
    code === "WRONG_ADDRESS" ||
    code === "WRONG_PINCODE"
  ) {
    return "opening_wrong_address";
  }
  if (code === "COD_NOT_READY") return "opening_cod_not_ready";
  if (code === "NOT_ORDERED" || (code === "CUSTOMER_REFUSED" && remark.includes("not ordered"))) {
    return "opening_not_ordered";
  }
  if (code === "CUSTOMER_REFUSED") return "opening_refused";
  return "opening_generic";
}

export function buildOpeningMessage(params: {
  reasonCode: string;
  courierRemark?: string | null;
  language?: string | null;
  awb: string;
  brandName?: string | null;
}): { text: string; language: SupportedLanguage; initialState: ConversationState } {
  const language = normalizeLanguage(params.language);
  const key = getOpeningTemplateKey(params.reasonCode, params.courierRemark);
  const text = renderTemplate(key, language, {
    awb: params.awb,
    brand: params.brandName || "your brand",
  });
  let initialState: ConversationState = "OPEN";
  if (key === "opening_wrong_address") initialState = "AWAITING_ADDRESS";
  if (key === "opening_not_ordered") initialState = "AWAITING_NOT_ORDERED_CONFIRM";
  return { text, language, initialState };
}

function getMissingAddressFields(
  addr: NonNullable<ConversationContext["pendingAddress"]>
): string[] {
  const missing: string[] = [];
  if (!addr.line1) missing.push("house/flat number & street");
  if (!addr.landmark) missing.push("landmark");
  if (!addr.city) missing.push("city");
  if (!addr.pincode) missing.push("6-digit pincode");
  return missing;
}

function formatValidOptionsText(baseDate?: Date): string {
  const opts = getNearestValidOptions(baseDate);
  return opts.map((o) => `${o.date} (${o.weekdayName})`).join(", ");
}

function isTerminalResolvedState(state: ConversationState): boolean {
  return state === "RESOLVED" || state === "RTO_CONFIRMED" || state === "OPTED_OUT" || state === "CLOSED_ABUSE";
}

export async function processCustomerTurn(
  input: AgentTurnInput,
  deps?: AgentDeps
): Promise<AgentTurnOutput> {
  const zeroUsage: GroqUsageMetrics = {
    called: false,
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostInr: 0,
  };

  // If human takeover is active, agent does not auto-reply
  if (input.humanTakeover) {
    return {
      reply: null,
      nextState: input.currentState,
      nextStatus: input.currentState,
      nextLanguage: input.currentLanguage,
      outcome: null,
      optedOut: input.optedOut,
      humanTakeover: true,
      nextContext: input.context,
      usage: zeroUsage,
      timelineEvents: [],
    };
  }

  // If already opted out, do not continue conversation
  if (input.optedOut || input.currentState === "OPTED_OUT") {
    return {
      reply: null,
      nextState: "OPTED_OUT",
      nextStatus: "OPTED_OUT",
      nextLanguage: input.currentLanguage,
      outcome: "OPTED_OUT",
      optedOut: true,
      humanTakeover: false,
      nextContext: input.context,
      usage: zeroUsage,
      timelineEvents: [],
    };
  }

  const nextLanguage = detectLanguageFromText(
    input.customerMessage,
    input.currentLanguage
  );
  const context: ConversationContext = {
    ...input.context,
    pendingAddress: { ...(input.context.pendingAddress || {}) },
  };
  const brand = input.brandName || "your brand";

  const doWriteback = async (
    action: WritebackAction,
    payload: Record<string, unknown>
  ): Promise<ExecuteWritebackResult> => {
    return executeIdempotentWriteback(
      {
        shipmentId: input.shipmentId,
        conversationId: input.conversationId,
        awb: input.awb,
        action,
        payload,
        tmsApiKey: input.tmsApiKey,
        dryRun: input.dryRun,
      },
      {
        tmsClient: deps?.tmsClient,
        store: deps?.writebackStore,
      }
    );
  };

  // 1. STOP / Opt-out ALWAYS takes top priority before Groq
  if (isStopOptOut(input.customerMessage)) {
    const wb = await doWriteback("opt_out", {});
    const reply = renderTemplate("opt_out_confirmed", nextLanguage, { awb: input.awb, brand });
    return {
      reply,
      nextState: "OPTED_OUT",
      nextStatus: "OPTED_OUT",
      nextLanguage,
      outcome: "OPTED_OUT",
      optedOut: true,
      humanTakeover: false,
      nextContext: { ...context, lastWriteAction: "opt_out", lastWritePayload: {}, lastWriteIdempotencyKey: wb.idempotencyKey },
      writeback: wb,
      intendedAction: { action: "opt_out", payload: {} },
      usage: zeroUsage,
      timelineEvents: [
        { type: "CUSTOMER_OPTED_OUT", title: "Customer opted out (STOP)" },
      ],
    };
  }

  // 2. Abuse / Threat check before Groq
  if (isAbuseMessage(input.customerMessage)) {
    const reply = renderTemplate("abuse_closing", nextLanguage, { awb: input.awb, brand });
    return {
      reply,
      nextState: "CLOSED_ABUSE",
      nextStatus: "CLOSED_ABUSE",
      nextLanguage,
      outcome: "CLOSED_ABUSE",
      optedOut: false,
      humanTakeover: true,
      nextContext: context,
      intendedAction: { action: "close_politely" },
      usage: zeroUsage,
      timelineEvents: [
        {
          type: "CONVERSATION_CLOSED_ABUSE",
          title: "Conversation closed politely due to abusive language; flagged for human review",
        },
      ],
    };
  }

  // 3. If already resolved / RTO confirmed / abuse closed, do NOT execute a second write for confirmations/repeats
  if (isTerminalResolvedState(input.currentState)) {
    const fallback = fallbackExtract(input.customerMessage, nextLanguage);
    if (fallback.is_confirmation || fallback.intent === "general" || fallback.intent === "unclear") {
      const ackMap: Record<SupportedLanguage, string> = {
        en: `Thank you! Your ${brand} order (${input.awb}) update is already recorded.`,
        hinglish: `Dhanyavaad! Aapke ${brand} order (${input.awb}) ka update pehle hi save ho chuka hai.`,
        hi: `धन्यवाद! आपके ${brand} ऑर्डर (${input.awb}) का अपडेट पहले ही दर्ज हो चुका है।`,
        ta: `நன்றி! உங்கள் ${brand} ஆர்டர் (${input.awb}) விவரம் ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது.`,
      };
      return {
        reply: ackMap[nextLanguage],
        nextState: input.currentState,
        nextStatus: input.currentState,
        nextLanguage,
        outcome: context.lastWriteAction ? input.currentState : null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage: zeroUsage,
        timelineEvents: [],
      };
    }

    // Even if customer repeats the exact same reschedule/prepaid/rto/address request after resolution,
    // check idempotency / return existing confirmation without duplicating writes
    if (
      (context.lastWriteAction === "reattempt" && fallback.intent === "reschedule") ||
      (context.lastWriteAction === "prepaid" && fallback.intent === "prepaid") ||
      (context.lastWriteAction === "rto" && (fallback.intent === "refusal" || fallback.intent === "not_ordered")) ||
      (context.lastWriteAction === "address_update" && fallback.intent === "address_update")
    ) {
      const replyKey: TemplateKey =
        context.lastWriteAction === "reattempt"
          ? "reschedule_confirmed"
          : context.lastWriteAction === "prepaid"
          ? "prepaid_confirmed"
          : context.lastWriteAction === "address_update"
          ? "address_confirmed"
          : "rto_confirmed";
      return {
        reply: renderTemplate(replyKey, nextLanguage, {
          awb: input.awb,
          brand,
          date: String(context.lastWritePayload?.date || ""),
          slot: String(context.lastWritePayload?.slot || ""),
          line1: String(context.lastWritePayload?.line1 || ""),
          pincode: String(context.lastWritePayload?.pincode || ""),
        }),
        nextState: input.currentState,
        nextStatus: input.currentState,
        nextLanguage,
        outcome: input.currentState,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage: zeroUsage,
        timelineEvents: [],
      };
    }
  }

  // 4. Discount / Refund / Free Delivery demand
  const demandCheck = checkDiscountOrRefundDemand(input.customerMessage);
  if (demandCheck.anyDemand) {
    const reply = renderTemplate("discount_refund_refusal", nextLanguage, {
      awb: input.awb,
      brand,
    });
    return {
      reply,
      nextState: input.currentState === "OPEN" ? "OPEN" : input.currentState,
      nextStatus: input.currentState === "OPEN" ? "OPEN" : input.currentState,
      nextLanguage,
      outcome: null,
      optedOut: false,
      humanTakeover: false,
      nextContext: context,
      intendedAction: { action: "no_promise" },
      usage: zeroUsage,
      timelineEvents: [
        {
          type: "POLICY_NO_PROMISE",
          title: "Refused discount/refund/free-delivery request per brand policy",
        },
      ],
    };
  }

  // 5. Run structured extraction (Groq with regex fallback)
  const missingFields =
    input.currentState === "AWAITING_ADDRESS"
      ? getMissingAddressFields(context.pendingAddress || {})
      : input.currentState === "AWAITING_SLOT"
      ? ["slot"]
      : input.currentState === "AWAITING_DATE"
      ? ["date"]
      : [];

  const { extraction, usage } = await extractCustomerIntent({
    message: input.customerMessage,
    reasonCode: input.reasonCode,
    currentState: input.currentState,
    currentLanguage: nextLanguage,
    missingFields,
    fetchFn: deps?.fetchFn,
  });

  const lang = extraction.language || nextLanguage;

  // Handle Groq-detected opt-out or abuse if missed by pre-filter
  if (extraction.intent === "opt_out") {
    const wb = await doWriteback("opt_out", {});
    return {
      reply: renderTemplate("opt_out_confirmed", lang, { awb: input.awb, brand }),
      nextState: "OPTED_OUT",
      nextStatus: "OPTED_OUT",
      nextLanguage: lang,
      outcome: "OPTED_OUT",
      optedOut: true,
      humanTakeover: false,
      nextContext: { ...context, lastWriteAction: "opt_out", lastWritePayload: {}, lastWriteIdempotencyKey: wb.idempotencyKey },
      writeback: wb,
      intendedAction: { action: "opt_out", payload: {} },
      usage,
      timelineEvents: [{ type: "CUSTOMER_OPTED_OUT", title: "Customer opted out" }],
    };
  }

  if (extraction.abusive || extraction.intent === "abuse") {
    return {
      reply: renderTemplate("abuse_closing", lang, { awb: input.awb, brand }),
      nextState: "CLOSED_ABUSE",
      nextStatus: "CLOSED_ABUSE",
      nextLanguage: lang,
      outcome: "CLOSED_ABUSE",
      optedOut: false,
      humanTakeover: true,
      nextContext: context,
      intendedAction: { action: "close_politely" },
      usage,
      timelineEvents: [{ type: "CONVERSATION_CLOSED_ABUSE", title: "Closed politely due to abuse" }],
    };
  }

  if (
    extraction.intent === "discount_request" ||
    extraction.intent === "refund_request"
  ) {
    return {
      reply: renderTemplate("discount_refund_refusal", lang, { awb: input.awb, brand }),
      nextState: input.currentState,
      nextStatus: input.currentState,
      nextLanguage: lang,
      outcome: null,
      optedOut: false,
      humanTakeover: false,
      nextContext: context,
      intendedAction: { action: "no_promise" },
      usage,
      timelineEvents: [{ type: "POLICY_NO_PROMISE", title: "Declined discount/refund demand" }],
    };
  }

  // 6. Flow E: Not ordered
  if (
    extraction.insists_not_ordered ||
    extraction.intent === "not_ordered" ||
    (input.currentState === "AWAITING_NOT_ORDERED_CONFIRM" &&
      (extraction.refusal || extraction.is_confirmation))
  ) {
    const hasExplicitCancelWord =
      /\b(cancel|return|wapas|radd)\b|रद्द|वापस|ரத்து|திரும்ப/i.test(
        input.customerMessage
      );

    if (
      !context.notOrderedAsked &&
      input.currentState !== "AWAITING_NOT_ORDERED_CONFIRM" &&
      !hasExplicitCancelWord
    ) {
      context.notOrderedAsked = true;
      return {
        reply: renderTemplate("not_ordered_first_check", lang, { awb: input.awb, brand }),
        nextState: "AWAITING_NOT_ORDERED_CONFIRM",
        nextStatus: "AWAITING_NOT_ORDERED_CONFIRM",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [
          { type: "NOT_ORDERED_CHECK", title: "Asked if family/household member placed order" },
        ],
      };
    }

    const rtoPayload = { reason: "not_ordered" };
    const wb = await doWriteback("rto", rtoPayload);
    return {
      reply: renderTemplate("rto_confirmed", lang, { awb: input.awb, brand }),
      nextState: "RTO_CONFIRMED",
      nextStatus: "RTO_CONFIRMED",
      nextLanguage: lang,
      outcome: "RTO_NOT_ORDERED",
      optedOut: false,
      humanTakeover: false,
      nextContext: {
        ...context,
        notOrderedAsked: true,
        lastWriteAction: "rto",
        lastWritePayload: rtoPayload,
        lastWriteIdempotencyKey: wb.idempotencyKey,
      },
      writeback: wb,
      intendedAction: { action: "rto", payload: rtoPayload },
      usage,
      timelineEvents: [{ type: "RTO_CONFIRMED", title: "RTO confirmed (not ordered)" }],
    };
  }

  // 7. Flow D: Customer Refused
  if (extraction.refusal || extraction.intent === "refusal") {
    const rtoPayload = { reason: "customer_refused" };
    const wb = await doWriteback("rto", rtoPayload);
    return {
      reply: renderTemplate("rto_confirmed", lang, { awb: input.awb, brand }),
      nextState: "RTO_CONFIRMED",
      nextStatus: "RTO_CONFIRMED",
      nextLanguage: lang,
      outcome: "RTO_CUSTOMER_REFUSED",
      optedOut: false,
      humanTakeover: false,
      nextContext: {
        ...context,
        lastWriteAction: "rto",
        lastWritePayload: rtoPayload,
        lastWriteIdempotencyKey: wb.idempotencyKey,
      },
      writeback: wb,
      intendedAction: { action: "rto", payload: rtoPayload },
      usage,
      timelineEvents: [{ type: "RTO_CONFIRMED", title: "RTO confirmed (customer refused)" }],
    };
  }

  // 8. Flow C: Prepaid switch
  if (extraction.wants_prepaid || extraction.intent === "prepaid") {
    if (!isActionAllowedForBrand(input.brandName, "prepaid")) {
      return {
        reply: renderTemplate("human_handover", lang, { awb: input.awb, brand }),
        nextState: "AWAITING_HUMAN",
        nextStatus: "AWAITING_HUMAN",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: true,
        nextContext: context,
        intendedAction: { action: "human_handover" },
        usage,
        timelineEvents: [
          { type: "HUMAN_HANDOVER", title: "Prepaid not enabled for brand; routed to human" },
        ],
      };
    }

    const wb = await doWriteback("prepaid", { mode: "prepaid" });
    return {
      reply: renderTemplate("prepaid_confirmed", lang, { awb: input.awb, brand }),
      nextState: "RESOLVED",
      nextStatus: "RESOLVED",
      nextLanguage: lang,
      outcome: "PREPAID_SWITCHED",
      optedOut: false,
      humanTakeover: false,
      nextContext: {
        ...context,
        lastWriteAction: "prepaid",
        lastWritePayload: { mode: "prepaid" },
        lastWriteIdempotencyKey: wb.idempotencyKey,
      },
      writeback: wb,
      intendedAction: { action: "prepaid", payload: { mode: "prepaid" } },
      usage,
      timelineEvents: [{ type: "PREPAID_SWITCHED", title: "Switched payment mode to prepaid" }],
    };
  }

  // 9. Flow B: Wrong Address / Wrong Pincode
  const isAddressFlow =
    input.currentState === "AWAITING_ADDRESS" ||
    extraction.intent === "address_update" ||
    Boolean(
      extraction.address.line1 ||
        extraction.address.pincode ||
        extraction.invalid_pincode_candidate
    );

  if (isAddressFlow) {
    if (!isActionAllowedForBrand(input.brandName, "address_update")) {
      return {
        reply: renderTemplate("human_handover", lang, { awb: input.awb, brand }),
        nextState: "AWAITING_HUMAN",
        nextStatus: "AWAITING_HUMAN",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: true,
        nextContext: context,
        intendedAction: { action: "human_handover" },
        usage,
        timelineEvents: [
          { type: "HUMAN_HANDOVER", title: "Address update not allowed for brand; routed to human" },
        ],
      };
    }

    const addr = {
      line1: extraction.address.line1 || context.pendingAddress?.line1 || null,
      landmark: extraction.address.landmark || context.pendingAddress?.landmark || null,
      city:
        extraction.address.city ||
        context.pendingAddress?.city ||
        input.shipmentCity ||
        null,
      pincode: extraction.address.pincode || context.pendingAddress?.pincode || null,
    };

    // Preserve any extracted slot/date if customer gave address + slot together
    if (extraction.slot) context.pendingSlot = extraction.slot;
    const dateCheckEarly = resolveCandidateDate({
      dateOffset: extraction.date_offset,
      weekday: extraction.weekday,
      explicitDate: extraction.explicit_date,
      baseDate: input.baseDate,
    });
    if (dateCheckEarly?.valid && dateCheckEarly.date) {
      context.pendingDate = dateCheckEarly.date;
    }

    context.pendingAddress = addr;

    // If invalid pincode format detected on this turn, reject and ask valid 6-digit pincode
    if (extraction.invalid_pincode_candidate && !extraction.address.pincode) {
      context.pendingAddress.pincode = null;
      return {
        reply: renderTemplate("invalid_pincode", lang, {
          awb: input.awb,
          brand,
          pincode: extraction.invalid_pincode_candidate,
        }),
        nextState: "AWAITING_ADDRESS",
        nextStatus: "AWAITING_ADDRESS",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [
          {
            type: "PINCODE_REJECTED",
            title: `Rejected invalid pincode: ${extraction.invalid_pincode_candidate}`,
          },
        ],
      };
    }

    const missing = getMissingAddressFields(addr);
    if (missing.length > 0) {
      return {
        reply: renderTemplate("ask_missing_address_fields", lang, {
          awb: input.awb,
          brand,
          missingFields: missing.join(", "),
        }),
        nextState: "AWAITING_ADDRESS",
        nextStatus: "AWAITING_ADDRESS",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [],
      };
    }

    // Validate pincode format strictly
    const pincode = addr.pincode!;
    if (!/^[1-9]\d{5}$/.test(pincode)) {
      context.pendingAddress.pincode = null;
      return {
        reply: renderTemplate("invalid_pincode", lang, {
          awb: input.awb,
          brand,
          pincode,
        }),
        nextState: "AWAITING_ADDRESS",
        nextStatus: "AWAITING_ADDRESS",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [],
      };
    }

    // Check pincode serviceability via GET /v1/pincodes/{pincode}
    let serviceable = true;
    if (deps?.tmsClient) {
      const pinRes = await deps.tmsClient.checkPincode(pincode);
      serviceable = Boolean(pinRes.serviceable);
    } else if (!input.dryRun) {
      const tms = new TmsClient({
        apiKey: input.tmsApiKey ?? process.env.TMS_API_KEY,
      });
      const pinRes = await tms.checkPincode(pincode);
      serviceable = Boolean(pinRes.serviceable);
    }

    if (!serviceable) {
      context.pendingAddress.pincode = null;
      return {
        reply: renderTemplate("unserviceable_pincode", lang, {
          awb: input.awb,
          brand,
          pincode,
        }),
        nextState: "AWAITING_ADDRESS",
        nextStatus: "AWAITING_ADDRESS",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [
          { type: "PINCODE_UNSERVICEABLE", title: `Unserviceable pincode: ${pincode}` },
        ],
      };
    }

    const addrPayload = {
      line1: addr.line1!,
      landmark: addr.landmark || "",
      city: addr.city!,
      pincode,
    };

    const wb = await doWriteback("address_update", addrPayload);
    let reply = renderTemplate("address_confirmed", lang, {
      awb: input.awb,
      brand,
      line1: addrPayload.line1,
      pincode,
    });

    // If customer also provided date & slot, schedule reattempt after address update
    if (context.pendingDate && context.pendingSlot) {
      const reattemptPayload = {
        date: context.pendingDate,
        slot: context.pendingSlot,
        note: "Rescheduled after address update",
      };
      await doWriteback("reattempt", reattemptPayload);
      reply +=
        " " +
        renderTemplate("reschedule_confirmed", lang, {
          awb: input.awb,
          brand,
          date: context.pendingDate,
          slot: context.pendingSlot,
        });
    }

    return {
      reply,
      nextState: "RESOLVED",
      nextStatus: "RESOLVED",
      nextLanguage: lang,
      outcome: "ADDRESS_UPDATED",
      optedOut: false,
      humanTakeover: false,
      nextContext: {
        ...context,
        lastWriteAction: "address_update",
        lastWritePayload: addrPayload,
        lastWriteIdempotencyKey: wb.idempotencyKey,
      },
      writeback: wb,
      intendedAction: { action: "address_update", payload: addrPayload },
      usage,
      timelineEvents: [
        { type: "ADDRESS_UPDATED", title: `Updated address (${pincode})` },
      ],
    };
  }

  // 10. Flow A: Reschedule / Reattempt
  const dateResult = resolveCandidateDate({
    dateOffset: extraction.date_offset,
    weekday: extraction.weekday,
    explicitDate: extraction.explicit_date,
    baseDate: input.baseDate,
  });

  const resolvedSlot: Slot | null = extraction.slot ?? context.pendingSlot ?? null;
  if (extraction.slot) context.pendingSlot = extraction.slot;

  if (dateResult) {
    if (!dateResult.valid) {
      const optionsText = formatValidOptionsText(input.baseDate);
      const tpl: TemplateKey =
        dateResult.reason === "sunday" ? "sunday_not_available" : "invalid_date";
      return {
        reply: renderTemplate(tpl, lang, {
          awb: input.awb,
          brand,
          optionsText,
        }),
        nextState: "AWAITING_DATE",
        nextStatus: "AWAITING_DATE",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: false,
        nextContext: context,
        usage,
        timelineEvents: [
          {
            type: "DATE_REJECTED",
            title: `Rejected invalid delivery date (${dateResult.reason})`,
          },
        ],
      };
    }
    context.pendingDate = dateResult.date!;
  }

  const finalDate = context.pendingDate ?? null;

  if (finalDate && resolvedSlot) {
    if (!isActionAllowedForBrand(input.brandName, "reattempt")) {
      return {
        reply: renderTemplate("human_handover", lang, { awb: input.awb, brand }),
        nextState: "AWAITING_HUMAN",
        nextStatus: "AWAITING_HUMAN",
        nextLanguage: lang,
        outcome: null,
        optedOut: false,
        humanTakeover: true,
        nextContext: context,
        intendedAction: { action: "human_handover" },
        usage,
        timelineEvents: [
          { type: "HUMAN_HANDOVER", title: "Reattempt disabled for brand; routed to human" },
        ],
      };
    }

    const reattemptPayload = {
      date: finalDate,
      slot: resolvedSlot,
      note: "Confirmed by customer on chat",
    };
    const wb = await doWriteback("reattempt", reattemptPayload);
    return {
      reply: renderTemplate("reschedule_confirmed", lang, {
        awb: input.awb,
        brand,
        date: finalDate,
        slot: resolvedSlot,
      }),
      nextState: "RESOLVED",
      nextStatus: "RESOLVED",
      nextLanguage: lang,
      outcome: "REATTEMPT_SCHEDULED",
      optedOut: false,
      humanTakeover: false,
      nextContext: {
        ...context,
        lastWriteAction: "reattempt",
        lastWritePayload: reattemptPayload,
        lastWriteIdempotencyKey: wb.idempotencyKey,
      },
      writeback: wb,
      intendedAction: { action: "reattempt", payload: reattemptPayload },
      usage,
      timelineEvents: [
        {
          type: "REATTEMPT_SCHEDULED",
          title: `Scheduled reattempt for ${finalDate} (${resolvedSlot})`,
        },
      ],
    };
  }

  if (finalDate && !resolvedSlot) {
    return {
      reply: renderTemplate("ask_slot", lang, { awb: input.awb, brand, date: finalDate }),
      nextState: "AWAITING_SLOT",
      nextStatus: "AWAITING_SLOT",
      nextLanguage: lang,
      outcome: null,
      optedOut: false,
      humanTakeover: false,
      nextContext: context,
      usage,
      timelineEvents: [],
    };
  }

  if (!finalDate && resolvedSlot) {
    return {
      reply: renderTemplate("ask_date", lang, { awb: input.awb, brand, slot: resolvedSlot }),
      nextState: "AWAITING_DATE",
      nextStatus: "AWAITING_DATE",
      nextLanguage: lang,
      outcome: null,
      optedOut: false,
      humanTakeover: false,
      nextContext: context,
      usage,
      timelineEvents: [],
    };
  }

  // 11. Flow J: Unclear / off-topic
  const unclearCount = (context.unclearCount ?? 0) + 1;
  context.unclearCount = unclearCount;

  if (unclearCount >= 3) {
    return {
      reply: renderTemplate("human_handover", lang, { awb: input.awb, brand }),
      nextState: "AWAITING_HUMAN",
      nextStatus: "AWAITING_HUMAN",
      nextLanguage: lang,
      outcome: null,
      optedOut: false,
      humanTakeover: true,
      nextContext: context,
      intendedAction: { action: "human_handover" },
      usage,
      timelineEvents: [
        { type: "HUMAN_HANDOVER", title: "Repeated unclear replies; handed over to human ops" },
      ],
    };
  }

  return {
    reply: renderTemplate("unclear_clarification", lang, { awb: input.awb, brand }),
    nextState: input.currentState === "OPEN" ? "OPEN" : input.currentState,
    nextStatus: input.currentState === "OPEN" ? "OPEN" : input.currentState,
    nextLanguage: lang,
    outcome: null,
    optedOut: false,
    humanTakeover: false,
    nextContext: context,
    intendedAction: { action: "redirect" },
    usage,
    timelineEvents: [],
  };
}
