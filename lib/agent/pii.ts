export function maskPhone(phone?: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskCustomerName(name?: string | null): string | null {
  if (!name) return null;
  return name
    .trim()
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? "*" : `${part[0]}${"*".repeat(Math.min(4, part.length - 1))}`))
    .join(" ");
}

/**
 * Masks phone numbers, emails, OTP/card-like digit sequences, and sensitive PII
 * before sending customer messages to Groq or writing logs.
 * Preserves 6-digit Indian pincodes (e.g. 560038) and 5-digit partial pincodes in address flows
 * when they are not 10-digit phones or OTPs.
 */
export function maskPiiForLlm(text: string): string {
  if (!text) return "";
  let out = text;

  // Mask emails
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]");

  // Mask Indian mobile numbers (+91 / 91 / 0 prefix optional, 10 digits starting 6-9)
  out = out.replace(/(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b/g, "[PHONE]");

  // Mask any 10-16 digit number (card / bank / phone)
  out = out.replace(/\b\d{10,16}\b/g, "[NUMBER]");

  // Mask explicit OTP / PIN references (4-6 digits right after otp/pin keyword, NOT pincode)
  out = out.replace(
    /\b(otp|one time password|upi pin|cvv|atm pin)\s*(?:is|:|=)?\s*\d{4,6}\b/gi,
    "$1 [REDACTED]"
  );

  return out;
}

export function maskPiiForLogs(text: string): string {
  let out = maskPiiForLlm(text);
  // Also mask explicit house/flat numbers in logs
  out = out.replace(
    /\b(?:Flat|House|Plot|Door|H\.?\s*No\.?)\s*[A-Za-z0-9\-\/]+/gi,
    "[ADDRESS_LINE]"
  );
  return out;
}
