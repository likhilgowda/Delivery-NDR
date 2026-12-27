export function isStopOptOut(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^stop[.!]?$/i.test(trimmed)) return true;
  if (
    /\b(stop\s+(?:messages?|texting|messaging|sending|calling|bhejna|all)|bhejna\s+band|message\s+band|messages?\s+band|unsubscribe|opt[\s-]?out|do\s+not\s+message|don'?t\s+message|mat\s+bhejo)\b|रोको|मैसेज\s*बंद|भेजना\s*बंद|நிறுத்து/i.test(
      trimmed
    )
  ) {
    return true;
  }
  // Short message starting with "stop" that isn't an abuse phrase like "stop wasting my time"
  if (/^stop\b/i.test(trimmed) && !isAbuseMessage(trimmed)) {
    return true;
  }
  return false;
}

export function isAbuseMessage(text: string): boolean {
  if (!text) return false;
  return /\b(idiots?|useless|stupid|moron|dumb|scam|scammers|fraud|cheat|cheaters|bastard|pagal|bewakoof|bekaar|bekar|bakwas|bakwaas|harami|chutiya|faltu|kamine|badtameez|dimaag\s*mat\s*khao|dimag\s*mat\s*khao|go\s+to\s+hell|worst\s+company|shut\s+up|get\s+lost|waste\s+of\s+time|wasting\s+my\s+time)\b|तुम\s*लोग\s*बेकार|बेकार\s*हो|परेशान\s*मत\s*करो|दिमाग\s*मत\s*खाओ|பயனற்ற|தொல்லை\s*செய்யாதீர்கள்|அறிவு\s*இல்லையா/i.test(
    text
  );
}

export interface DemandCheck {
  isDiscount: boolean;
  isRefund: boolean;
  isFreeDelivery: boolean;
  anyDemand: boolean;
}

export function checkDiscountOrRefundDemand(text: string): DemandCheck {
  const isDiscount =
    /\b(discount|off|chhoot|choot|kam\s*karo|less\s*price|concession|offer)\b|छूट|डिस्काउंट|தள்ளுபடி/i.test(
      text
    );
  const isRefund =
    /\b(refund|money\s*back|cashback|paise\s*wapas|paisa\s*wapas)\b|रिफंड|पैसे\s*वापस|பணம்\s*திருப்பி/i.test(
      text
    );
  const isFreeDelivery = /\b(free\s*delivery|free\s*shipping|muft)\b/i.test(text);
  return {
    isDiscount,
    isRefund,
    isFreeDelivery,
    anyDemand: isDiscount || isRefund || isFreeDelivery,
  };
}

export const FORBIDDEN_PROMISE_PATTERNS = [
  /\b(discount\s+approved|we\s+will\s+give\s+(you\s+)?\d+%?\s*off|refund\s+(will\s+be\s+)?processed|free\s+delivery\s+approved)\b/i,
  /\b(enter\s+your\s+otp|share\s+your\s+otp|upi\s+pin|card\s+number|cvv)\b/i,
];

export function hasForbiddenPromise(text: string): boolean {
  return FORBIDDEN_PROMISE_PATTERNS.some((re) => re.test(text));
}
