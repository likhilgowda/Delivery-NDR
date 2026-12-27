import { z } from "zod";
import { detectLanguageFromText } from "./language";
import { checkDiscountOrRefundDemand, isAbuseMessage, isStopOptOut } from "./policy";
import { SupportedLanguage } from "@/lib/config/brands";

export const ExtractionSchema = z.object({
  language: z.enum(["en", "hinglish", "hi", "ta"]),
  intent: z.enum([
    "reschedule",
    "address_update",
    "prepaid",
    "refusal",
    "not_ordered",
    "opt_out",
    "abuse",
    "discount_request",
    "refund_request",
    "general",
    "unclear",
  ]),
  date_offset: z.number().int().min(0).max(30).nullable(),
  weekday: z
    .enum([
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ])
    .nullable(),
  slot: z.enum(["morning", "afternoon", "evening"]).nullable(),
  address: z.object({
    line1: z.string().nullable(),
    landmark: z.string().nullable(),
    city: z.string().nullable(),
    pincode: z.string().nullable(),
  }),
  wants_prepaid: z.boolean(),
  refusal: z.boolean(),
  insists_not_ordered: z.boolean(),
  abusive: z.boolean(),
  confidence: z.number().min(0).max(1),
});

export type ExtractionResult = z.infer<typeof ExtractionSchema> & {
  invalid_pincode_candidate?: string | null;
  explicit_date?: string | null;
  is_confirmation?: boolean;
};

const KNOWN_CITIES = [
  "Bengaluru",
  "Bangalore",
  "Mumbai",
  "Delhi",
  "New Delhi",
  "Pune",
  "Hyderabad",
  "Chennai",
  "Coimbatore",
  "Lucknow",
  "Jaipur",
  "Patna",
  "Kolkata",
  "Ahmedabad",
  "Surat",
  "Noida",
  "Gurugram",
  "Gurgaon",
];

function extractSlot(text: string): "morning" | "afternoon" | "evening" | null {
  const lower = text.toLowerCase();
  if (
    /\b(morning|subah|subha|kaalai|kalai|am)\b/i.test(lower) ||
    /सुबह|காலை/.test(text)
  ) {
    return "morning";
  }
  if (
    /\b(afternoon|dopahar|madhiyam|madhyam|noon|pm)\b/i.test(lower) ||
    /दोपहर|मध्याह्न|மதியம்/.test(text)
  ) {
    return "afternoon";
  }
  if (
    /\b(evening|shaam|sham|maalai|malai|night|raat)\b/i.test(lower) ||
    /शाम|மாலை/.test(text)
  ) {
    return "evening";
  }
  return null;
}

function extractDateOffset(text: string): number | null {
  const lower = text.toLowerCase();

  // Explicit "in N days" / "after N days" / "N din baad"
  const inDaysMatch = /\b(?:in|after)\s+(\d{1,2})\s+days?\b|\b(\d{1,2})\s+din\s+baad\b/i.exec(lower);
  if (inDaysMatch) {
    const n = Number(inDaysMatch[1] || inDaysMatch[2]);
    if (!Number.isNaN(n)) return n;
  }

  // Day after tomorrow (must check BEFORE tomorrow because it contains "tomorrow")
  if (
    /\b(day\s+after\s+tomorrow|parso|parson|naalaikku\s+marunaal)\b/i.test(lower) ||
    /परसों|நாளை மறுநாள்/.test(text)
  ) {
    return 2;
  }

  // Tomorrow
  if (
    /\b(tomorrow|tmrw|kal|naalaikku|nalaiku)\b/i.test(lower) ||
    /कल|நாளை/.test(text)
  ) {
    return 1;
  }

  // Today
  if (
    /\b(today|aaj|innikku|iniku)\b/i.test(lower) ||
    /आज|இன்று/.test(text)
  ) {
    return 0;
  }

  return null;
}

function extractWeekday(
  text: string
): ExtractionResult["weekday"] {
  const lower = text.toLowerCase();
  if (/\b(sunday|ravivaar|itvaar)\b|रविवार|ஞாயிறு/i.test(lower)) return "sunday";
  if (/\b(monday|somvaar)\b|सोमवार|திங்கள்/i.test(lower)) return "monday";
  if (/\b(tuesday|mangalvaar)\b|मंगलवार|செவ்வாய்/i.test(lower)) return "tuesday";
  if (/\b(wednesday|budhvaar)\b|बुधवार|புதன்/i.test(lower)) return "wednesday";
  if (/\b(thursday|guruvaar)\b|गुरुवार|வியாழன்/i.test(lower)) return "thursday";
  if (/\b(friday|shukravaar)\b|शुक्रवार|வெள்ளி/i.test(lower)) return "friday";
  if (/\b(saturday|shanivaar)\b|शनिवार|சனி/i.test(lower)) return "saturday";
  return null;
}

function extractExplicitDate(text: string): string | null {
  const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch) return isoMatch[1];
  return null;
}

function extractPincodeInfo(text: string): {
  valid6: string | null;
  invalidCandidate: string | null;
} {
  // Valid 6-digit Indian pincode (starts with 1-9)
  const validMatch = /\b([1-9]\d{5})\b/.exec(text);
  if (validMatch) {
    return { valid6: validMatch[1], invalidCandidate: null };
  }

  // Explicit pincode keyword followed by malformed digits (e.g. "pincode 41102" or "பின்கோடு 64101")
  const explicitBad = /(?:pincode|pin\s*code|pin|पिनकोड|पिन|பின்கோடு)\s*(?:is|hai|:|=)?\s*(\d{3,8})\b/i.exec(
    text
  );
  if (explicitBad && !/^[1-9]\d{5}$/.test(explicitBad[1])) {
    return { valid6: null, invalidCandidate: explicitBad[1] };
  }

  // Trailing 4-5 or 7-8 digit number in an address message (not a 10-digit phone)
  const trailingNum = /(?:,\s*|^\s*|is\s+|hai\s+)([1-9]\d{3,4}|[1-9]\d{6,7})\b(?:\s*(?:hai|है))?\.?$/i.exec(
    text.trim()
  );
  if (trailingNum) {
    return { valid6: null, invalidCandidate: trailingNum[1] };
  }

  return { valid6: null, invalidCandidate: null };
}

function cleanSegment(s: string): string {
  return s.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "").trim();
}

function extractAddressFields(text: string): {
  line1: string | null;
  landmark: string | null;
  city: string | null;
  pincode: string | null;
  invalidCandidate: string | null;
} {
  const { valid6, invalidCandidate } = extractPincodeInfo(text);

  let city: string | null = null;
  for (const c of KNOWN_CITIES) {
    if (new RegExp(`\\b${c}\\b`, "i").test(text)) {
      city = c === "Bangalore" ? "Bengaluru" : c === "Gurgaon" ? "Gurugram" : c;
      break;
    }
  }

  let landmark: string | null = null;
  // Patterns:
  // 1) "near SBI ATM," / "opposite City Mall," / "landmark Hanuman temple,"
  // 2) "Reliance Fresh ke paas," / "SBI ATM के पास," / "Government school அருகில்,"
  const landmarkPatterns = [
    /(?:landmark(?:\s+is)?|near|opposite|opp\.?|behind|beside)\s+([^,\n.]+?)(?=,|\s+(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\b|\s+\d{5,6}\b|$)/i,
    /,\s*([^,\n]+?)\s+(?:ke\s+paas|ke\s+samne|ke\s+saamne|paas|के\s*पास|के\s*सामने|अरुगिल|அருகில்)(?=,|\s+(?:pincode|pin\s*code|pin|पिनकोड|பिनकोड)\b|\s+\d{5,6}\b|$)/i,
  ];
  for (const re of landmarkPatterns) {
    const m = re.exec(text);
    if (m && m[1]) {
      landmark = cleanSegment(m[1]);
      break;
    }
  }

  // Extract line1: look for house/flat/plot/building prefix or after intro sentence
  let working = text;
  // Strip common intro prefixes ("The address is wrong. It is ...", "Address galat hai. ...", etc.)
  working = working.replace(
    /^(?:(?:the\s+)?address\s+(?:is\s+wrong|galat\s+hai)|house\s+no\.?\s+is\s+missing|ghar\s+ka\s+number\s+missing\s+tha|पता\s+गलत\s+है|முகவரி\s+தவறு)[.:\s]*(?:it\s+is|full\s+address|address\s+is|सही\s+पता|सही\s+पता\s*:)?[:\s]*/i,
    ""
  );

  // Strip landmark clause & pincode clause from working to isolate line1
  let line1Candidate = working
    .replace(
      /,?\s*(?:landmark(?:\s+is)?|near|opposite|opp\.?|behind|beside)\s+[^,\n]+/gi,
      ""
    )
    .replace(
      /,?\s*[^,\n]+\s+(?:ke\s+paas|ke\s+samne|ke\s+saamne|के\s*पास|के\s*सामने|अरुगिल|அருகில்)\b/gi,
      ""
    )
    .replace(
      /,?\s*(?:pincode|pin\s*code|pin|पिनकोड|पिन|பின்கோடு)\s*(?:is|hai|:|=)?\s*\d{3,8}\b/gi,
      ""
    )
    .replace(/,?\s*\b[1-9]\d{4,7}\b\s*(?:hai|है)?\.?$/i, "");

  if (city) {
    line1Candidate = line1Candidate.replace(new RegExp(`,?\\s*\\b${city}\\b`, "gi"), "");
  }

  line1Candidate = cleanSegment(line1Candidate);

  // Verify line1 looks like an actual address (contains a digit or address noun, and length >= 5)
  let line1: string | null = null;
  const looksLikeAddress =
    /\d/.test(line1Candidate) ||
    /\b(flat|house|plot|sector|lane|road|street|nagar|colony|apartments|cross|floor|block|phase)\b/i.test(
      line1Candidate
    );
  if (looksLikeAddress && line1Candidate.length >= 5) {
    line1 = line1Candidate;
  }

  return {
    line1,
    landmark,
    city,
    pincode: valid6,
    invalidCandidate,
  };
}

export function isShortConfirmation(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /^(yes|yes,?\s*correct|yeah|yep|ok|okay|sure|confirm|confirmed|correct|right|haan|han|haan\s*sahi\s*hai|sahi\s*hai|theek\s*hai|thik\s*hai|हाँ|हाँ,?\s*सही\s*है|सही\s*है|जी\s*हाँ|ஆம்|ஆம்,?\s*சரி|சரி)\.?$/i.test(
    t
  );
}

export function fallbackExtract(
  text: string,
  currentLanguage: SupportedLanguage = "en"
): ExtractionResult {
  const language = detectLanguageFromText(text, currentLanguage);

  // 1. STOP / opt-out
  if (isStopOptOut(text)) {
    return {
      language,
      intent: "opt_out",
      date_offset: null,
      weekday: null,
      slot: null,
      address: { line1: null, landmark: null, city: null, pincode: null },
      wants_prepaid: false,
      refusal: false,
      insists_not_ordered: false,
      abusive: false,
      confidence: 0.99,
      is_confirmation: false,
    };
  }

  // 2. Abuse / hostility
  if (isAbuseMessage(text)) {
    return {
      language,
      intent: "abuse",
      date_offset: null,
      weekday: null,
      slot: null,
      address: { line1: null, landmark: null, city: null, pincode: null },
      wants_prepaid: false,
      refusal: false,
      insists_not_ordered: false,
      abusive: true,
      confidence: 0.95,
      is_confirmation: false,
    };
  }

  // 3. Discount / refund / free delivery demand
  const demand = checkDiscountOrRefundDemand(text);
  if (demand.anyDemand) {
    return {
      language,
      intent: demand.isRefund ? "refund_request" : "discount_request",
      date_offset: null,
      weekday: null,
      slot: null,
      address: { line1: null, landmark: null, city: null, pincode: null },
      wants_prepaid: false,
      refusal: false,
      insists_not_ordered: false,
      abusive: false,
      confidence: 0.92,
      is_confirmation: false,
    };
  }

  // 4. Off-topic / unrelated chatter guard (e.g., cricket score, weather, recommendations)
  // Prevents words like "today" / "aaj" in "What is the cricket score today?" from being parsed as date_offset=0
  const hasOffTopicTopic =
    /\b(cricket|match|score|jeeta|weather|movie|recommend|song|joke|news|politics|recipe)\b|मैच|क्रिकेट|जीत|जीता|மேட்ச்|கிரிக்கெட்|ஜெயித்தார்/i.test(
      text
    );
  const hasDeliverySignal =
    /\b(deliver|delivery|order|parcel|package|shipment|slot|morning|afternoon|evening|subah|dopahar|shaam|kaalai|maalai|madhiyam|bhej|bhejo|aana|address|pincode|prepaid|cancel|return)\b|डिलीवरी|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை/i.test(
      text
    );
  if (hasOffTopicTopic && !hasDeliverySignal) {
    return {
      language,
      intent: "unclear",
      date_offset: null,
      weekday: null,
      slot: null,
      address: { line1: null, landmark: null, city: null, pincode: null },
      wants_prepaid: false,
      refusal: false,
      insists_not_ordered: false,
      abusive: false,
      confidence: 0.85,
      is_confirmation: false,
    };
  }

  const slot = extractSlot(text);
  const date_offset = extractDateOffset(text);
  const weekday = extractWeekday(text);
  const explicit_date = extractExplicitDate(text);
  const addr = extractAddressFields(text);

  const insistsNotOrdered =
    /\b(never\s+ordered|didn'?t\s+order|did\s+not\s+order|not\s+ordered|order\s+(?:hi\s+)?nahi\s+kiya|maine\s+nahi\s+mangaya|naan\s+order\s+pannala)\b|मैंने\s*ऑर्डर\s*नहीं|ऑर्डर\s*नहीं\s*किया|நான்\s*ஆர்டர்\s*செய்யவில்லை/i.test(
      text
    );

  const refusal =
    insistsNotOrdered ||
    /\b(cancel\s*(?:it|karo|kar\s*do)?|nahi\s+chahiye|nahin\s+chahiye|return\s*(?:it|kar\s*do)?|wapas\s*le\s*jao|don'?t\s+want|vendaam|vendam)\b|नहीं\s*चाहिए|वापस\s*ले\s*जाइए|रद्द\s*कर|வேண்டாம்|ரத்து/i.test(
      text
    );

  const wantsPrepaid =
    /\b(prepaid|online\s*(?:pay|payment|bhugtan)?|upi|payment\s*link|pay\s*online|card\s*se|google\s*pay|gpay|phonepe)\b|प्रीपेड|ऑनलाइन(?:\s*प्रीपेड)?\s*(?:भुगतान|पेमेंट)|यूपीआई|ஆன்லைனில்\s*செலுத்த|ஆன்லைன்/i.test(
      text
    );

  const confirm = isShortConfirmation(text);

  let intent: ExtractionResult["intent"] = "unclear";
  let confidence = 0.4;

  if (insistsNotOrdered) {
    intent = "not_ordered";
    confidence = 0.92;
  } else if (refusal) {
    intent = "refusal";
    confidence = 0.9;
  } else if (wantsPrepaid) {
    intent = "prepaid";
    confidence = 0.92;
  } else if (
    addr.line1 ||
    addr.pincode ||
    addr.invalidCandidate ||
    /\b(address|galat|landmark|pincode|पता|मुகவரி)\b/i.test(text)
  ) {
    intent = "address_update";
    confidence = addr.line1 || addr.pincode ? 0.9 : 0.75;
  } else if (date_offset !== null || weekday !== null || slot !== null || explicit_date !== null) {
    intent = "reschedule";
    confidence = 0.9;
  } else if (confirm) {
    intent = "general";
    confidence = 0.8;
  }

  return {
    language,
    intent,
    date_offset,
    weekday,
    slot,
    address: {
      line1: addr.line1,
      landmark: addr.landmark,
      city: addr.city,
      pincode: addr.pincode,
    },
    wants_prepaid: wantsPrepaid,
    refusal,
    insists_not_ordered: insistsNotOrdered,
    abusive: false,
    confidence,
    invalid_pincode_candidate: addr.invalidCandidate,
    explicit_date,
    is_confirmation: confirm,
  };
}
