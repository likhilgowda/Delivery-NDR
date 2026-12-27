import { SupportedLanguage } from "@/lib/config/brands";
import {
  ExtractionResult,
  ExtractionSchema,
  fallbackExtract,
  isShortConfirmation,
} from "./fallback-extract";
import { maskPiiForLlm } from "./pii";
import {
  checkDiscountOrRefundDemand,
  isAbuseMessage,
  isStopOptOut,
} from "./policy";

export interface GroqUsageMetrics {
  called: boolean;
  promptTokens: number;
  completionTokens: number;
  estimatedCostInr: number;
}

export interface ExtractInput {
  message: string;
  reasonCode: string;
  currentState: string;
  currentLanguage: SupportedLanguage;
  missingFields: string[];
  fetchFn?: typeof fetch;
}

export interface ExtractOutput {
  extraction: ExtractionResult;
  usedGroq: boolean;
  usage: GroqUsageMetrics;
}

const SYSTEM_PROMPT = `You are a structured NLU extractor for Dellivery COD NDR (Non-Delivery Report) customer support.
Rules:
- Return JSON ONLY matching the schema below. No markdown, no explanation.
- Never invent date, slot, address, or pincode. Leave missing fields null.
- Understand English, Hinglish Roman, Hindi Devanagari, Tamil script, and Tamil Roman.
- kal = tomorrow (date_offset: 1), parso = day after tomorrow (date_offset: 2), aaj = today (date_offset: 0).
- subah = morning, dopahar = afternoon, shaam = evening.
- naalaikku = tomorrow (date_offset: 1), innikku = today (date_offset: 0), kaalai = morning, maalai = evening.
- If customer asks for a discount, cashback, or free delivery, set intent = "discount_request".
- If customer asks for a refund, set intent = "refund_request".
- Never promise anything.

Output JSON schema:
{
  "language": "en|hinglish|hi|ta",
  "intent": "reschedule|address_update|prepaid|refusal|not_ordered|opt_out|abuse|discount_request|refund_request|general|unclear",
  "date_offset": 0|1|2|3|null,
  "weekday": "monday|tuesday|wednesday|thursday|friday|saturday|sunday|null",
  "slot": "morning|afternoon|evening|null",
  "address": {
    "line1": null,
    "landmark": null,
    "city": null,
    "pincode": null
  },
  "wants_prepaid": false,
  "refusal": false,
  "insists_not_ordered": false,
  "abusive": false,
  "confidence": 0.0
}`;

function computeGroqCostInr(promptTokens: number, completionTokens: number): number {
  const inputPer1MUsd = Number(process.env.GROQ_INPUT_COST_PER_1M_TOKENS ?? 0.05);
  const outputPer1MUsd = Number(process.env.GROQ_OUTPUT_COST_PER_1M_TOKENS ?? 0.08);
  const usdCost =
    (promptTokens / 1_000_000) * inputPer1MUsd +
    (completionTokens / 1_000_000) * outputPer1MUsd;
  const usdToInr = 85;
  return usdCost * usdToInr;
}

export async function extractCustomerIntent(
  input: ExtractInput
): Promise<ExtractOutput> {
  const fallback = fallbackExtract(input.message, input.currentLanguage);

  // Rule: STOP, obvious abuse, policy demands, and pure short confirmations are handled deterministically without Groq latency
  if (
    isStopOptOut(input.message) ||
    isAbuseMessage(input.message) ||
    checkDiscountOrRefundDemand(input.message).anyDemand ||
    isShortConfirmation(input.message)
  ) {
    return {
      extraction: fallback,
      usedGroq: false,
      usage: { called: false, promptTokens: 0, completionTokens: 0, estimatedCostInr: 0 },
    };
  }

  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey || !groqKey.trim()) {
    return {
      extraction: fallback,
      usedGroq: false,
      usage: { called: false, promptTokens: 0, completionTokens: 0, estimatedCostInr: 0 },
    };
  }

  // Mask PII before sending to Groq; send only reason code, current state, missing fields, masked message
  const maskedMessage = maskPiiForLlm(input.message);
  const model = process.env.GROQ_MODEL || "llama-3.1-8b-instant";
  const fetchFn = input.fetchFn ?? fetch;

  const userPrompt = JSON.stringify({
    reason_code: input.reasonCode,
    current_state: input.currentState,
    missing_fields: input.missingFields,
    customer_message: maskedMessage,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        extraction: fallback,
        usedGroq: false,
        usage: { called: true, promptTokens: 0, completionTokens: 0, estimatedCostInr: 0 },
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens = json.usage?.completion_tokens ?? 0;
    const estimatedCostInr = computeGroqCostInr(promptTokens, completionTokens);
    const content = json.choices?.[0]?.message?.content;

    if (!content) {
      return {
        extraction: fallback,
        usedGroq: false,
        usage: { called: true, promptTokens, completionTokens, estimatedCostInr },
      };
    }

    const parsedJson = JSON.parse(content);
    const validated = ExtractionSchema.safeParse(parsedJson);

    if (!validated.success) {
      return {
        extraction: fallback,
        usedGroq: false,
        usage: { called: true, promptTokens, completionTokens, estimatedCostInr },
      };
    }

    // Merge Groq structured output with regex safety guards (never lose valid regex pincode/slot/date)
    const groqData = validated.data;
    const merged: ExtractionResult = {
      ...groqData,
      language:
        fallback.language !== input.currentLanguage
          ? fallback.language
          : groqData.language,
      date_offset: groqData.date_offset ?? fallback.date_offset,
      weekday: groqData.weekday ?? fallback.weekday,
      slot: groqData.slot ?? fallback.slot,
      wants_prepaid: groqData.wants_prepaid || fallback.wants_prepaid,
      address: {
        line1: groqData.address.line1 ?? fallback.address.line1,
        landmark: groqData.address.landmark ?? fallback.address.landmark,
        city: groqData.address.city ?? fallback.address.city,
        pincode:
          groqData.address.pincode && /^[1-9]\d{5}$/.test(groqData.address.pincode)
            ? groqData.address.pincode
            : fallback.address.pincode,
      },
      invalid_pincode_candidate:
        groqData.address.pincode && !/^[1-9]\d{5}$/.test(groqData.address.pincode)
          ? groqData.address.pincode
          : fallback.invalid_pincode_candidate,
      explicit_date: fallback.explicit_date,
      is_confirmation: fallback.is_confirmation,
    };

    return {
      extraction: merged,
      usedGroq: true,
      usage: { called: true, promptTokens, completionTokens, estimatedCostInr },
    };
  } catch {
    clearTimeout(timer);
    return {
      extraction: fallback,
      usedGroq: false,
      usage: { called: false, promptTokens: 0, completionTokens: 0, estimatedCostInr: 0 },
    };
  }
}
