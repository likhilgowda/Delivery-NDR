import { SupportedLanguage } from "@/lib/config/brands";

export interface VoiceScriptParams {
  awb: string;
  brand?: string | null;
  reasonCode: string;
  language: SupportedLanguage;
}

export function buildVoiceScript(params: VoiceScriptParams): string {
  const brand = params.brand || "your brand";
  const awb = params.awb;

  switch (params.language) {
    case "hi":
      return `नमस्ते! यह Dellivery की ओर से आपके ${brand} ऑर्डर (${awb}) के लिए ऑटोमेटेड कॉल है। कल सुबह डिलीवरी के लिए 1 दबाएं, कल दोपहर के लिए 2, कल शाम के लिए 3, ऑनलाइन प्रीपेड लिंक के लिए 4, या कॉल बंद करने के लिए 9 दबाएं। आप बोलकर भी अपनी पसंद बता सकते हैं।`;
    case "hinglish":
      return `Namaste! Yeh Dellivery ki taraf se aapke ${brand} order (${awb}) ke liye automated call hai. Kal subah delivery ke liye 1 dabayein, kal dopahar ke liye 2, kal shaam ke liye 3, online prepaid payment link ke liye 4, ya messages band karne ke liye 9 dabayein. Aap bolkar bhi apna slot bata sakte hain.`;
    case "ta":
      return `வணக்கம்! இது Dellivery நிறுவனத்தின் ${brand} ஆர்டர் (${awb}) குறித்த தானியங்கி அழைப்பு. நாளை காலை டெலிவரிக்கு 1 அழுத்தவும், நாளை மதியம் 2, நாளை மாலை 3, ஆன்லைன் ப்ரீபெய்டு இணைப்புக்கு 4, அல்லது நிறுத்த 9 அழுத்தவும். நீங்கள் பேசியும் தெரிவிக்கலாம்.`;
    case "en":
    default:
      return `Hello! This is an automated delivery rescue call from Dellivery regarding your ${brand} order (${awb}). Press 1 for tomorrow morning, 2 for tomorrow afternoon, 3 for tomorrow evening, 4 to switch to online prepaid payment, or 9 to opt out. You can also speak your preferred date and slot.`;
  }
}

export function mapVoiceInputToCustomerMessage(input: {
  dtmfDigit?: string | null;
  speechText?: string | null;
  language: SupportedLanguage;
}): string | null {
  const digit = input.dtmfDigit?.trim();
  const speech = input.speechText?.trim();

  if (digit) {
    const byLang: Record<SupportedLanguage, Record<string, string>> = {
      en: {
        "1": "Deliver tomorrow morning",
        "2": "Deliver tomorrow afternoon",
        "3": "Deliver tomorrow evening",
        "4": "Switch to online prepaid payment",
        "9": "STOP",
      },
      hinglish: {
        "1": "kal subah bhej do",
        "2": "kal dopahar bhej do",
        "3": "kal shaam bhej do",
        "4": "online prepaid payment link bhej do",
        "9": "STOP",
      },
      hi: {
        "1": "कल सुबह भेज दीजिए",
        "2": "कल दोपहर भेज दीजिए",
        "3": "कल शाम भेज दीजिए",
        "4": "ऑनलाइन प्रीपेड भुगतान करना है",
        "9": "STOP",
      },
      ta: {
        "1": "நாளை காலை டெலிவரி செய்யுங்கள்",
        "2": "நாளை மதியம் டெலிவரி செய்யுங்கள்",
        "3": "நாளை மாலை டெலிவரி செய்யுங்கள்",
        "4": "ஆன்லைனில் செலுத்தலாமா?",
        "9": "STOP",
      },
    };
    const mapped = byLang[input.language]?.[digit] || byLang.en[digit];
    if (mapped) return mapped;
  }

  if (speech && speech.length > 0) {
    return speech;
  }

  return null;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function getTwilioVoiceLocale(lang: SupportedLanguage): string {
  if (lang === "hi" || lang === "hinglish") return "hi-IN";
  if (lang === "ta") return "ta-IN";
  return "en-IN";
}

export function buildTwimlGatherXml(params: {
  scriptText: string;
  language: SupportedLanguage;
  webhookUrl: string;
}): string {
  const locale = getTwilioVoiceLocale(params.language);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="dtmf speech" numDigits="1" timeout="6" language="${locale}" action="${escapeXml(
    params.webhookUrl
  )}" method="POST">
    <Say language="${locale}">${escapeXml(params.scriptText)}</Say>
  </Gather>
  <Say language="${locale}">We did not receive an input. Our team will follow up shortly. Goodbye.</Say>
  <Hangup/>
</Response>`;
}

export function buildTwimlReplyXml(
  replyText: string,
  language: SupportedLanguage
): string {
  const locale = getTwilioVoiceLocale(language);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say language="${locale}">${escapeXml(replyText)}</Say>
  <Hangup/>
</Response>`;
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
}

export async function dispatchOutboundVoiceCall(params: {
  toPhone?: string | null;
  scriptText: string;
  language: SupportedLanguage;
  conversationId: string;
  fetchFn?: typeof fetch;
}): Promise<{
  provider: "twilio" | "simulator";
  status: "INITIATED" | "NO_ANSWER" | "FAILED";
  externalCallSid: string | null;
  error?: string;
}> {
  if (!isTwilioConfigured() || !params.toPhone) {
    return {
      provider: "simulator",
      status: "INITIATED",
      externalCallSid: null,
    };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const token = process.env.TWILIO_AUTH_TOKEN!.trim();
  const from = process.env.TWILIO_FROM_NUMBER!.trim();
  const baseUrl = (process.env.APP_BASE_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
  const webhookUrl = `${baseUrl}/api/voice/webhook?conversationId=${encodeURIComponent(
    params.conversationId
  )}`;

  const twiml = buildTwimlGatherXml({
    scriptText: params.scriptText,
    language: params.language,
    webhookUrl,
  });

  const form = new URLSearchParams();
  form.set("To", params.toPhone);
  form.set("From", from);
  form.set("Twiml", twiml);

  const fetchFn = params.fetchFn ?? fetch;
  const auth = Buffer.from(`${sid}:${token}`).toString("base64");

  try {
    const res = await fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      }
    );

    const data = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };

    if (!res.ok) {
      return {
        provider: "twilio",
        status: "FAILED",
        externalCallSid: null,
        error: data.message || `Twilio HTTP ${res.status}`,
      };
    }

    return {
      provider: "twilio",
      status: "INITIATED",
      externalCallSid: data.sid || null,
    };
  } catch (err) {
    return {
      provider: "twilio",
      status: "FAILED",
      externalCallSid: null,
      error: err instanceof Error ? err.message : "Twilio request failed",
    };
  }
}
