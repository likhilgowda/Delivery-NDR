import { SupportedLanguage } from "@/lib/config/brands";
import { Slot } from "./date-slot";

export type TemplateKey =
  | "opening_unreachable"
  | "opening_unavailable"
  | "opening_wrong_address"
  | "opening_cod_not_ready"
  | "opening_refused"
  | "opening_not_ordered"
  | "opening_generic"
  | "ask_slot"
  | "ask_date"
  | "ask_missing_address_fields"
  | "invalid_date"
  | "sunday_not_available"
  | "invalid_pincode"
  | "unserviceable_pincode"
  | "reschedule_confirmed"
  | "address_confirmed"
  | "prepaid_confirmed"
  | "rto_confirmed"
  | "opt_out_confirmed"
  | "abuse_closing"
  | "discount_refund_refusal"
  | "reminder"
  | "unclear_clarification"
  | "human_handover"
  | "not_ordered_first_check";

export interface TemplateVars {
  awb?: string;
  brand?: string;
  date?: string;
  slot?: Slot | string;
  missingFields?: string;
  optionsText?: string;
  pincode?: string;
  line1?: string;
  landmark?: string;
  city?: string;
}

const SLOT_LABELS: Record<SupportedLanguage, Record<string, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah (morning)", afternoon: "dopahar (afternoon)", evening: "shaam (evening)" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};

function slotText(lang: SupportedLanguage, slot?: string): string {
  if (!slot) return "";
  return SLOT_LABELS[lang][slot] || slot;
}

export function renderTemplate(
  key: TemplateKey,
  lang: SupportedLanguage,
  vars: TemplateVars = {}
): string {
  const awb = vars.awb || "your order";
  const brand = vars.brand || "your brand";
  const date = vars.date || "";
  const slot = slotText(lang, vars.slot);
  const missing = vars.missingFields || "house/flat number, landmark, city, pincode";
  const options = vars.optionsText || "today to next 3 days (except Sunday)";
  const pin = vars.pincode || "";

  const dict: Record<SupportedLanguage, Record<TemplateKey, string>> = {
    en: {
      opening_unreachable: `Hi! We tried delivering your ${brand} order (${awb}), but couldn't reach you. When can we re-attempt delivery? Please share a date (today to next 3 days, Mon–Sat) and slot (morning, afternoon, or evening).`,
      opening_unavailable: `Hi! Our courier missed you while delivering your ${brand} order (${awb}). Which date (today to next 3 days, Mon–Sat) and slot (morning, afternoon, or evening) works best for re-delivery?`,
      opening_wrong_address: `Hi! We couldn't complete delivery for your ${brand} order (${awb}) due to an address/pincode issue. Please share your complete address: house/flat no., landmark, city, and 6-digit pincode.`,
      opening_cod_not_ready: `Hi! Delivery for your ${brand} COD order (${awb}) failed because cash wasn't ready. Would you like to switch to online prepaid payment (we'll send a payment link) or reschedule for another slot?`,
      opening_refused: `Hi! Our courier marked your ${brand} order (${awb}) as refused at delivery. Would you like to reschedule delivery or confirm cancellation (return)?`,
      opening_not_ordered: `Hi! We noted that your ${brand} order (${awb}) was marked "not ordered". Could a family or household member have placed it, or should we cancel and return it?`,
      opening_generic: `Hi! Your ${brand} order (${awb}) could not be delivered today. Please tell us if you'd like to reschedule (date & slot), update your address, switch to prepaid, or return it.`,
      ask_slot: `Got it (${date}). Which delivery slot works best — morning, afternoon, or evening?`,
      ask_date: `Got it (${slot} slot). Which date works for you (today to next 3 days, excluding Sunday)?`,
      ask_missing_address_fields: `Thanks! Please also share the missing address details so we can update it: ${missing}.`,
      invalid_date: `We can only schedule re-attempts from today up to 3 days ahead (Mon–Sat). Valid options: ${options}. Which date & slot would you prefer?`,
      sunday_not_available: `Deliveries are not available on Sundays. Nearest valid dates: ${options}. Please pick one along with morning, afternoon, or evening.`,
      invalid_pincode: `That pincode (${pin}) doesn't look like a valid 6-digit pincode. Please share a valid 6-digit pincode.`,
      unserviceable_pincode: `Sorry, pincode ${pin} is currently not serviceable for delivery. Please share an alternate serviceable pincode/address, or let us know if you'd like to return the order.`,
      reschedule_confirmed: `Confirmed! Your ${brand} order (${awb}) is scheduled for re-delivery on ${date} (${slot}). Reply STOP anytime to opt out.`,
      address_confirmed: `Address updated for ${awb} (${vars.line1 || ""}, pincode ${pin}). Our delivery partner will attempt delivery at the updated address.`,
      prepaid_confirmed: `Done! Your order (${awb}) is switched to prepaid. You will receive the official payment link shortly.`,
      rto_confirmed: `Understood. We have confirmed return-to-origin (RTO) for order ${awb}. Thank you for letting us know.`,
      opt_out_confirmed: `You have been opted out of delivery updates for ${awb}. We will not message you again.`,
      abuse_closing: `We understand you're frustrated. We're ending this chat politely and passing your case to our support team if needed. Take care.`,
      discount_refund_refusal: `Sorry, we cannot offer any discount, refund, or free delivery here. However, we can reschedule delivery, update your address, switch COD to prepaid, or arrange a return. How would you like to proceed?`,
      reminder: `Quick reminder regarding your ${brand} order (${awb}): please share a convenient delivery slot, updated address, or let us know if you want to cancel. Reply STOP to opt out.`,
      unclear_clarification: `I can help with your ${brand} order (${awb}). Please choose one: 1) New delivery date & slot, 2) Correct address, 3) Pay online (prepaid), or 4) Cancel/return.`,
      human_handover: `Thank you. I am connecting your ${awb} case to a human specialist from our ops team who will assist you shortly.`,
      not_ordered_first_check: `Just to double-check before cancelling ${awb}: could someone else in your family or household have placed this ${brand} order? If not, let us know and we'll cancel it right away.`,
    },
    hinglish: {
      opening_unreachable: `Namaste! Aapka ${brand} order (${awb}) deliver karne ki koshish hui thi par call connect nahi hua. Re-delivery ke liye kaunsi date (aaj se agle 3 din, Sunday chhodkar) aur slot (subah, dopahar, ya shaam) theek rahega?`,
      opening_unavailable: `Namaste! Aapka ${brand} order (${awb}) delivery ke waqt aap ghar par nahi the. Re-attempt ke liye date (aaj se 3 din tak, Mon–Sat) aur slot (subah/dopahar/shaam) batayein.`,
      opening_wrong_address: `Namaste! Aapke ${brand} order (${awb}) mein address/pincode issue aaya hai. Kripya poora address bhejein: house/flat no., landmark, city aur 6-digit pincode.`,
      opening_cod_not_ready: `Namaste! Aapke ${brand} COD order (${awb}) ki delivery cash ready na hone se nahi ho payi. Kya aap online prepaid payment karna chahenge (payment link bhejenge) ya naya slot schedule karein?`,
      opening_refused: `Namaste! Courier ne aapka ${brand} order (${awb}) refused mark kiya hai. Kya aap re-delivery chahte hain ya order cancel/return kar dein?`,
      opening_not_ordered: `Namaste! Aapke ${brand} order (${awb}) par "not ordered" mark hua hai. Kya family mein kisi ne order kiya hoga, ya hum ise cancel/return kar dein?`,
      opening_generic: `Namaste! Aapka ${brand} order (${awb}) aaj deliver nahi ho paya. Batayein aap reschedule karna chahte hain, address update karein, prepaid switch karein, ya return karein?`,
      ask_slot: `Theek hai (${date}). Kaunsa slot sahi rahega — subah, dopahar, ya shaam?`,
      ask_date: `Theek hai (${slot}). Kaunsi date sahi rahegi (aaj se agle 3 din, Sunday chhodkar)?`,
      ask_missing_address_fields: `Dhanyavaad! Address update karne ke liye kripya yeh details bhi bhejein: ${missing}.`,
      invalid_date: `Re-delivery sirf aaj se agle 3 din tak (Mon–Sat) book ho sakti hai. Valid dates: ${options}. Kripya inmein se date aur slot batayein.`,
      sunday_not_available: `Sunday ko delivery nahi hoti hai. Nearest valid dates: ${options}. Kripya inmein se date aur slot (subah/dopahar/shaam) batayein.`,
      invalid_pincode: `Yeh pincode (${pin}) valid 6-digit pincode nahi lag raha. Kripya sahi 6-digit pincode bhejein.`,
      unserviceable_pincode: `Maaf kijiye, pincode ${pin} par abhi delivery serviceable nahi hai. Kripya koi aur sahi pincode/address bhejein ya return confirm karein.`,
      reschedule_confirmed: `Confirm ho gaya! Aapka ${brand} order (${awb}) ${date} ko ${slot} mein deliver karne ke liye schedule ho gaya hai.`,
      address_confirmed: `Order ${awb} ka address update ho gaya hai (${vars.line1 || ""}, pincode ${pin}). Agli koshish naye address par hogi.`,
      prepaid_confirmed: `Done! Aapka order (${awb}) prepaid mein switch ho gaya hai. Aapko jald hi payment link mil jayega.`,
      rto_confirmed: `Samajh gaye. Order ${awb} ke liye return (RTO) confirm kar diya gaya hai. Dhanyavaad.`,
      opt_out_confirmed: `Aapko order ${awb} ke messages se opt-out kar diya gaya hai. Ab aapko dobara message nahi aayega.`,
      abuse_closing: `Hum aapki pareshani samajhte hain. Hum yeh chat yahin vinamrata se band kar rahe hain aur zaroorat padne par ops team ko de rahe hain.`,
      discount_refund_refusal: `Maaf kijiye, hum yahan koi discount, refund ya free delivery nahi de sakte. Hum aapki delivery reschedule, address update, prepaid switch ya return mein madad kar sakte hain. Batayein kya karein?`,
      reminder: `Reminder: Aapke ${brand} order (${awb}) ke liye kripya naya slot, sahi address ya cancellation batayein. Band karne ke liye STOP likhein.`,
      unclear_clarification: `Main aapke ${brand} order (${awb}) mein madad kar sakta hoon. Kripya batayein: 1) Nayi date aur slot, 2) Address update, 3) Online prepaid payment, ya 4) Cancel/return.`,
      human_handover: `Dhanyavaad. Main aapka ${awb} case hamari ops team ke specialist ko de raha hoon, woh jald madad karenge.`,
      not_ordered_first_check: `Cancel karne se pehle ek baar confirm kar lein: kya aapke ghar ya family mein kisi ne yeh ${brand} order (${awb}) mangaya ho? Agar nahi, toh batayein hum turant cancel kar denge.`,
    },
    hi: {
      opening_unreachable: `नमस्ते! आपका ${brand} ऑर्डर (${awb}) डिलीवर करने की कोशिश की गई लेकिन आपसे संपर्क नहीं हो सका। कृपया नई डिलीवरी की तारीख (आज से अगले 3 दिन, रविवार छोड़कर) और समय (सुबह, दोपहर या शाम) बताएं।`,
      opening_unavailable: `नमस्ते! आपका ${brand} ऑर्डर (${awb}) डिलीवरी के समय आप उपलब्ध नहीं थे। कृपया दोबारा डिलीवरी के लिए तारीख (आज से 3 दिन के भीतर, सोम–शनि) और स्लॉट (सुबह/दोपहर/शाम) बताएं।`,
      opening_wrong_address: `नमस्ते! आपके ${brand} ऑर्डर (${awb}) में पते/पिनकोड की समस्या के कारण डिलीवरी नहीं हो सकी। कृपया पूरा पता भेजें: मकान/फ्लैट नंबर, लैंडमार्क, शहर और 6 अंकों का पिनकोड।`,
      opening_cod_not_ready: `नमस्ते! आपके ${brand} COD ऑर्डर (${awb}) की डिलीवरी नकद तैयार न होने के कारण नहीं हो सकी। क्या आप ऑनलाइन प्रीपेड भुगतान करना चाहेंगे (हम पेमेंट लिंक भेजेंगे) या नया स्लॉट बुक करें?`,
      opening_refused: `नमस्ते! कूरियर ने आपका ${brand} ऑर्डर (${awb}) अस्वीकृत (refused) चिह्नित किया है। क्या आप इसे दोबारा मंगवाना चाहते हैं या वापस (cancel/return) करना चाहते हैं?`,
      opening_not_ordered: `नमस्ते! आपके ${brand} ऑर्डर (${awb}) पर "ऑर्डर नहीं किया" दर्ज हुआ है। क्या परिवार में किसी सदस्य ने इसे मंगवाया हो सकता है, या हम इसे रद्द कर दें?`,
      opening_generic: `नमस्ते! आपका ${brand} ऑर्डर (${awb}) आज डिलीवर नहीं हो सका। कृपया बताएं कि आप नया स्लॉट चुनना चाहते हैं, पता बदलना चाहते हैं, प्रीपेड करना चाहते हैं या रद्द करना चाहते हैं?`,
      ask_slot: `ठीक है (${date})। कौन सा समय सही रहेगा — सुबह, दोपहर या शाम?`,
      ask_date: `ठीक है (${slot})। कौन सी तारीख सही रहेगी (आज से अगले 3 दिन, रविवार छोड़कर)?`,
      ask_missing_address_fields: `धन्यवाद! पता अपडेट करने के लिए कृपया ये विवरण भी भेजें: ${missing}।`,
      invalid_date: `दोबारा डिलीवरी केवल आज से अगले 3 दिनों के भीतर (सोमवार–शनिवार) ही हो सकती है। उपलब्ध तारीखें: ${options}। कृपया तारीख और समय बताएं।`,
      sunday_not_available: `रविवार को डिलीवरी उपलब्ध नहीं है। नजदीकी उपलब्ध तारीखें: ${options}। कृपया इनमें से तारीख और समय (सुबह/दोपहर/शाम) चुनें।`,
      invalid_pincode: `यह पिनकोड (${pin}) सही 6 अंकों का नहीं है। कृपया सही 6 अंकों का पिनकोड भेजें।`,
      unserviceable_pincode: `क्षमा करें, पिनकोड ${pin} पर अभी डिलीवरी उपलब्ध नहीं है। कृपया कोई दूसरा पिनकोड/पता दें या ऑर्डर वापसी की पुष्टि करें।`,
      reschedule_confirmed: `पुष्टि हो गई! आपका ${brand} ऑर्डर (${awb}) ${date} को ${slot} में डिलीवरी के लिए शेड्यूल कर दिया गया है।`,
      address_confirmed: `ऑर्डर ${awb} का पता अपडेट हो गया है (${vars.line1 || ""}, पिनकोड ${pin})। अगली डिलीवरी नए पते पर होगी।`,
      prepaid_confirmed: `हो गया! आपका ऑर्डर (${awb}) प्रीपेड में बदल दिया गया है। आपको जल्द ही पेमेंट लिंक प्राप्त होगा।`,
      rto_confirmed: `समझ गए। ऑर्डर ${awb} के लिए वापसी (RTO) की पुष्टि कर दी गई है। धन्यवाद।`,
      opt_out_confirmed: `ऑर्डर ${awb} के संदेशों से आपको ऑप्ट-आउट कर दिया गया है। अब आपको कोई संदेश नहीं भेजा जाएगा।`,
      abuse_closing: `हम आपकी असुविधा समझते हैं। हम यह चैट विनम्रता से यहीं समाप्त कर रहे हैं और आवश्यकता होने पर हमारी सपोर्ट टीम को भेज रहे हैं।`,
      discount_refund_refusal: `क्षमा करें, हम यहां कोई छूट (discount), रिफंड या मुफ्त डिलीवरी नहीं दे सकते। हालांकि हम डिलीवरी का समय बदल सकते हैं, पता अपडेट कर सकते हैं, प्रीपेड कर सकते हैं या ऑर्डर वापस कर सकते हैं। बताएं क्या करें?`,
      reminder: `अनुस्मारक: आपके ${brand} ऑर्डर (${awb}) के लिए कृपया नया डिलीवरी समय, सही पता या रद्दीकरण बताएं। बंद करने के लिए STOP लिखें।`,
      unclear_clarification: `मैं आपके ${brand} ऑर्डर (${awb}) में सहायता कर सकता हूँ। कृपया चुनें: 1) नई तारीख व समय, 2) पता सुधार, 3) ऑनलाइन प्रीपेड भुगतान, या 4) रद्द/वापसी।`,
      human_handover: `धन्यवाद। मैं आपका ${awb} मामला हमारी ऑप्स टीम के विशेषज्ञ को भेज रहा हूँ, वे जल्द संपर्क करेंगे।`,
      not_ordered_first_check: `रद्द करने से पहले कृपया जांच लें: क्या आपके घर या परिवार में किसी ने यह ${brand} ऑर्डर (${awb}) मंगवाया था? यदि नहीं, तो बताएं हम तुरंत रद्द कर देंगे।`,
    },
    ta: {
      opening_unreachable: `வணக்கம்! உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி செய்ய முயற்சித்தோம், ஆனால் தொடர்பு கொள்ள முடியவில்லை. மறு டெலிவரிக்கு எந்த தேதி (இன்று முதல் அடுத்த 3 நாட்களுக்குள், ஞாயிறு தவிர) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) வசதியாக இருக்கும்?`,
      opening_unavailable: `வணக்கம்! உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி நேரத்தில் நீங்கள் இல்லை. மறு டெலிவரிக்கு தேதி (இன்று முதல் 3 நாட்களுக்குள், திங்கள்–சனி) மற்றும் நேரம் (காலை/மதியம்/மாலை) தெரிவிக்கவும்.`,
      opening_wrong_address: `வணக்கம்! முகவரி/பின்கோடு சிக்கலால் உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி செய்ய முடியவில்லை. வீட்டு எண், அடையாளம் (landmark), நகரம் மற்றும் 6 இலக்க பின்கோடு ஆகியவற்றை அனுப்பவும்.`,
      opening_cod_not_ready: `வணக்கம்! பணம் தயாராக இல்லாததால் உங்கள் ${brand} COD ஆர்டர் (${awb}) டெலிவரி ஆகவில்லை. ஆன்லைன் ப்ரீபெய்டு (payment link) மாற்ற வேண்டுமா அல்லது வேறு நேரம் குறிக்கலாமா?`,
      opening_refused: `வணக்கம்! உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரியில் மறுக்கப்பட்டதாகக் குறிக்கப்பட்டுள்ளது. மறு டெலிவரி வேண்டுமா அல்லது ரத்து (return) செய்யலாமா?`,
      opening_not_ordered: `வணக்கம்! உங்கள் ${brand} ஆர்டர் (${awb}) "ஆர்டர் செய்யவில்லை" எனக் குறிக்கப்பட்டுள்ளது. குடும்பத்தினர் யாராவது ஆர்டர் செய்திருக்கலாமா, அல்லது ரத்து செய்யலாமா?`,
      opening_generic: `வணக்கம்! உங்கள் ${brand} ஆர்டர் (${awb}) இன்று டெலிவரி செய்ய முடியவில்லை. புதிய நேரம், முகவரி மாற்றம், ஆன்லைன் பணம் அல்லது ரத்து இதில் எது வேண்டும் எனத் தெரிவிக்கவும்.`,
      ask_slot: `சரி (${date}). எந்த நேரம் வசதியாக இருக்கும் — காலை, மதியம் அல்லது மாலை?`,
      ask_date: `சரி (${slot}). எந்த தேதி வசதியாக இருக்கும் (இன்று முதல் அடுத்த 3 நாட்களுக்குள், ஞாயிறு தவிர)?`,
      ask_missing_address_fields: `நன்றி! முகவரியை புதுப்பிக்க விடுபட்ட விவரங்களையும் அனுப்பவும்: ${missing}.`,
      invalid_date: `இன்று முதல் அடுத்த 3 நாட்களுக்குள் (திங்கள்–சனி) மட்டுமே மறு டெலிவரி குறிக்க முடியும். கிடைக்கும் தேதிகள்: ${options}. தேதி மற்றும் நேரத்தைத் தெரிவிக்கவும்.`,
      sunday_not_available: `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அருகிலுள்ள தேதிகள்: ${options}. இவற்றில் ஒரு தேதி மற்றும் நேரத்தை (காலை/மதியம்/மாலை) தேர்ந்தெடுக்கவும்.`,
      invalid_pincode: `இந்த பின்கோடு (${pin}) சரியான 6 இலக்க எண் அல்ல. சரியான 6 இலக்க பின்கோடு அனுப்பவும்.`,
      unserviceable_pincode: `மன்னிக்கவும், ${pin} பின்கோடுக்கு தற்போது டெலிவரி சேவை இல்லை. வேறு சரியான முகவரி/பின்கோடு தரவும் அல்லது ஆர்டரை ரத்து செய்ய வேண்டுமா எனக் கூறவும்.`,
      reschedule_confirmed: `உறுதி செய்யப்பட்டது! உங்கள் ${brand} ஆர்டர் (${awb}) ${date} அன்று ${slot} நேரத்தில் டெலிவரி செய்ய குறிக்கப்பட்டுள்ளது.`,
      address_confirmed: `ஆர்டர் ${awb} முகவரி புதுப்பிக்கப்பட்டது (${vars.line1 || ""}, பின்கோடு ${pin}). புதிய முகவரியில் டெலிவரி முயற்சி செய்யப்படும்.`,
      prepaid_confirmed: `சரி! உங்கள் ஆர்டர் (${awb}) ப்ரீபெய்டு முறைக்கு மாற்றப்பட்டது. கட்டண இணைப்பு (payment link) விரைவில் வரும்.`,
      rto_confirmed: `புரிந்தது. ஆர்டர் ${awb} திரும்பப் பெறுதல் (RTO) உறுதி செய்யப்பட்டது. நன்றி.`,
      opt_out_confirmed: `ஆர்டர் ${awb} தொடர்பான செய்திகளில் இருந்து நீங்கள் நீக்கப்பட்டுள்ளீர்கள். இனி செய்தி அனுப்பப்படாது.`,
      abuse_closing: `உங்கள் சிரமத்தை புரிந்துகொள்கிறோம். இந்த உரையாடலை மரியாதையுடன் முடித்து, தேவைப்பட்டால் எங்கள் ஆதரவு குழுவுக்கு அனுப்புகிறோம்.`,
      discount_refund_refusal: `மன்னிக்கவும், இங்கே தள்ளுபடி, பணம் திருப்பித் தருதல் அல்லது இலவச டெலிவரி வழங்க முடியாது. ஆனால் டெலிவரி நேரம் மாற்றம், முகவரி திருத்தம், ஆன்லைன் கட்டணம் அல்லது ரத்து செய்ய உதவலாம். எது வேண்டும் எனத் தெரிவிக்கவும்.`,
      reminder: `நினைவூட்டல்: உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி நேரம், முகவரி அல்லது ரத்து விவரத்தைத் தெரிவிக்கவும். நிறுத்த STOP என அனுப்பவும்.`,
      unclear_clarification: `உங்கள் ${brand} ஆர்டர் (${awb}) குறித்து உதவலாம். தயவுசெய்து தேர்ந்தெடுக்கவும்: 1) புதிய தேதி & நேரம், 2) முகவரி திருத்தம், 3) ஆன்லைன் கட்டணம், 4) ரத்து/திரும்பப் பெறுதல்.`,
      human_handover: `நன்றி. உங்கள் ${awb} வழக்கை எங்கள் ஆப்ஸ் குழு நிபுணரிடம் ஒப்படைக்கிறேன்; விரைவில் தொடர்பு கொள்வார்கள்.`,
      not_ordered_first_check: `ரத்து செய்வதற்கு முன் ஒருமுறை சரிபார்க்கவும்: உங்கள் குடும்பத்தில் யாராவது இந்த ${brand} ஆர்டரை (${awb}) செய்திருக்கலாமா? இல்லையெனில் உடனே ரத்து செய்கிறோம்.`,
    },
  };

  return dict[lang][key];
}
