import { SupportedLanguage } from "@/lib/config/brands";

export function normalizeLanguage(lang?: string | null): SupportedLanguage {
  if (!lang) return "en";
  const lower = lang.trim().toLowerCase();
  if (lower === "hi" || lower === "hindi") return "hi";
  if (lower === "hinglish" || lower === "hi-latn") return "hinglish";
  if (lower === "ta" || lower === "tamil") return "ta";
  return "en";
}

const HINGLISH_MARKERS =
  /\b(kal|aaj|parso|subah|subha|dopahar|shaam|sham|nahi|nahin|bhej|bhejo|ghar|mera|meri|galat|chahiye|karo|kardo|karna|theek|thik|sahi|haan|han|paas|saamne|samne|wapas|mangaya|pagal|kyun|baar|paisa|paise|lunga|aana|kaun|jeeta|kya|hai|tha|toh|mein|pe|ko|se|hoga|raha|batao|mat)\b/i;

const TAMIL_ROMAN_MARKERS =
  /\b(naalaikku|nalaiku|innikku|iniku|kaalai|kalai|maalai|malai|madhiyam|veedu|veetla|enakku|vendaam|vendam|pannala|sari|seri|theriyala|illa|aama|anuppunga|mudiyala|naan)\b/i;

const ENGLISH_STRONG_MARKERS =
  /\b(tomorrow|today|day after tomorrow|morning|afternoon|evening|address|wrong|house|flat|landmark|pincode|deliver|delivery|cancel|never ordered|online|prepaid|payment|discount|refund|useless|idiots|wasting|recommend|cricket|score)\b/i;

export function detectLanguageFromText(
  text: string,
  currentLanguage: SupportedLanguage = "en"
): SupportedLanguage {
  if (!text || !text.trim()) return currentLanguage;

  // 1. Devanagari script -> Hindi script
  if (/[\u0900-\u097F]/.test(text)) {
    return "hi";
  }

  // 2. Tamil script -> Tamil
  if (/[\u0B80-\u0BFF]/.test(text)) {
    return "ta";
  }

  // 3. Tamil Roman markers
  if (TAMIL_ROMAN_MARKERS.test(text)) {
    return "ta";
  }

  // 4. Hinglish Roman markers
  if (HINGLISH_MARKERS.test(text)) {
    return "hinglish";
  }

  // 5. Short neutral replies like "STOP", "OK", "110016", "Yes, correct" should preserve language
  // unless strong English markers appear and current language wasn't already English
  if (ENGLISH_STRONG_MARKERS.test(text)) {
    return "en";
  }

  return currentLanguage;
}
