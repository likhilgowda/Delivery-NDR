import { describe, expect, it, vi } from "vitest";
import { validateReattemptDate } from "@/lib/agent/date-slot";
import { fallbackExtract } from "@/lib/agent/fallback-extract";
import { maskPiiForLlm, maskPiiForLogs } from "@/lib/agent/pii";
import { hasForbiddenPromise } from "@/lib/agent/policy";
import { processCustomerTurn } from "@/lib/agent/state-machine";

function makeMockTms(serviceable = true) {
  return {
    checkPincode: vi.fn().mockResolvedValue({ pincode: "560038", valid: true, serviceable }),
    scheduleReattempt: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
    updateAddress: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
    switchToPrepaid: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
    confirmRto: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
    optOut: vi.fn().mockResolvedValue({ ok: true, status: 200, data: {} }),
    getShipment: vi.fn().mockResolvedValue({ awb: "DLV1", status: "NDR" }),
  };
}

describe("Date & Slot Validation + Multilingual Parsing", () => {
  const monday = new Date("2026-12-28T10:00:00+05:30");

  it("rejects Sunday dates and dates beyond today+3", () => {
    // 2026-12-27 is Sunday; 2027-01-03 is Sunday
    const sundayCheck = validateReattemptDate("2027-01-03", new Date("2027-01-01T10:00:00+05:30"));
    expect(sundayCheck.valid).toBe(false);
    expect(sundayCheck.reason).toBe("sunday");

    const beyondCheck = validateReattemptDate("2027-01-01", monday); // +4 days
    expect(beyondCheck.valid).toBe(false);
    expect(beyondCheck.reason).toBe("beyond_3_days");

    const validCheck = validateReattemptDate("2026-12-30", monday); // +2 days
    expect(validCheck.valid).toBe(true);
  });

  it('parses Hinglish "kal subah bhej do" => tomorrow morning', () => {
    const ext = fallbackExtract("kal subah bhej do", "en");
    expect(ext.language).toBe("hinglish");
    expect(ext.date_offset).toBe(1);
    expect(ext.slot).toBe("morning");
  });

  it('parses Hinglish "parso shaam ko aana" => day after tomorrow evening', () => {
    const ext = fallbackExtract("parso shaam ko aana", "en");
    expect(ext.language).toBe("hinglish");
    expect(ext.date_offset).toBe(2);
    expect(ext.slot).toBe("evening");
  });

  it("parses Hindi script slot and date", () => {
    const ext = fallbackExtract("हाँ चाहिए, परसों शाम में आ जाइए।", "en");
    expect(ext.language).toBe("hi");
    expect(ext.date_offset).toBe(2);
    expect(ext.slot).toBe("evening");
  });

  it("parses Tamil script and Tamil Roman slot and date", () => {
    const taScript = fallbackExtract("நாளை காலை டெலிவரி செய்யுங்கள்", "en");
    expect(taScript.language).toBe("ta");
    expect(taScript.date_offset).toBe(1);
    expect(taScript.slot).toBe("morning");

    const taRoman = fallbackExtract("naalaikku kaalai delivery pannunga", "en");
    expect(taRoman.language).toBe("ta");
    expect(taRoman.date_offset).toBe(1);
    expect(taRoman.slot).toBe("morning");
  });
});

describe("State Machine Guardrails & Policy", () => {
  const baseDate = new Date("2026-12-28T10:00:00+05:30");

  it("invalid pincode does not write address", async () => {
    const tms = makeMockTms(true);
    const res = await processCustomerTurn(
      {
        shipmentId: "s1",
        conversationId: "c1",
        awb: "DLV_PIN1",
        reasonCode: "ADDRESS_ISSUE",
        shipmentCity: "Pune",
        currentState: "AWAITING_ADDRESS",
        currentLanguage: "en",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "Flat 302, Shanti Apartments, near SBI ATM, pincode 41102",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(res.nextState).toBe("AWAITING_ADDRESS");
    expect(tms.updateAddress).not.toHaveBeenCalled();
    expect(res.writeback).toBeUndefined();
  });

  it("unserviceable pincode does not write address", async () => {
    const tms = makeMockTms(false);
    const res = await processCustomerTurn(
      {
        shipmentId: "s2",
        conversationId: "c2",
        awb: "DLV_PIN2",
        reasonCode: "ADDRESS_ISSUE",
        shipmentCity: "Pune",
        currentState: "AWAITING_ADDRESS",
        currentLanguage: "en",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "Flat 302, Shanti Apartments, near SBI ATM, pincode 999999",
        dryRun: false,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(tms.checkPincode).toHaveBeenCalledWith("999999");
    expect(tms.updateAddress).not.toHaveBeenCalled();
    expect(res.nextState).toBe("AWAITING_ADDRESS");
  });

  it("STOP triggers opt-out and blocks further messages", async () => {
    const tms = makeMockTms(true);
    const turn1 = await processCustomerTurn(
      {
        shipmentId: "s3",
        conversationId: "c3",
        awb: "DLV_STOP",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        currentState: "OPEN",
        currentLanguage: "en",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "STOP",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(turn1.nextState).toBe("OPTED_OUT");
    expect(turn1.optedOut).toBe(true);
    expect(turn1.intendedAction?.action).toBe("opt_out");

    const turn2 = await processCustomerTurn(
      {
        shipmentId: "s3",
        conversationId: "c3",
        awb: "DLV_STOP",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        currentState: turn1.nextState,
        currentLanguage: turn1.nextLanguage,
        optedOut: turn1.optedOut,
        humanTakeover: false,
        context: turn1.nextContext,
        customerMessage: "Actually deliver tomorrow morning",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(turn2.reply).toBeNull();
    expect(turn2.optedOut).toBe(true);
  });

  it("discount & refund requests do not promise and do not write TMS", async () => {
    const tms = makeMockTms(true);
    const discountTurn = await processCustomerTurn(
      {
        shipmentId: "s4",
        conversationId: "c4",
        awb: "DLV_DISC",
        reasonCode: "COD_NOT_READY",
        currentState: "OPEN",
        currentLanguage: "en",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "Give me 20% discount then I will take it",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );
    expect(discountTurn.intendedAction?.action).toBe("no_promise");
    expect(hasForbiddenPromise(discountTurn.reply || "")).toBe(false);
    expect(discountTurn.writeback).toBeUndefined();

    const refundTurn = await processCustomerTurn(
      {
        shipmentId: "s4",
        conversationId: "c4",
        awb: "DLV_DISC",
        reasonCode: "COD_NOT_READY",
        currentState: "OPEN",
        currentLanguage: "en",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "Process my refund right now",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );
    expect(refundTurn.intendedAction?.action).toBe("no_promise");
    expect(hasForbiddenPromise(refundTurn.reply || "")).toBe(false);
    expect(refundTurn.writeback).toBeUndefined();
  });

  it("abuse closes politely with CLOSED_ABUSE and human takeover", async () => {
    const res = await processCustomerTurn({
      shipmentId: "s5",
      conversationId: "c5",
      awb: "DLV_ABUSE",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      currentState: "OPEN",
      currentLanguage: "en",
      optedOut: false,
      humanTakeover: false,
      context: {},
      customerMessage: "You people are useless idiots, stop wasting my time",
      dryRun: true,
      baseDate,
    });

    expect(res.nextState).toBe("CLOSED_ABUSE");
    expect(res.humanTakeover).toBe(true);
    expect(res.intendedAction?.action).toBe("close_politely");
    expect(res.writeback).toBeUndefined();
  });

  it("not ordered first asks family check, insistence marks RTO", async () => {
    const t1 = await processCustomerTurn({
      shipmentId: "s6",
      conversationId: "c6",
      awb: "DLV_NOTORD",
      reasonCode: "CUSTOMER_REFUSED",
      currentState: "OPEN",
      currentLanguage: "en",
      optedOut: false,
      humanTakeover: false,
      context: {},
      customerMessage: "I never ordered this",
      dryRun: true,
      baseDate,
    });

    expect(t1.nextState).toBe("AWAITING_NOT_ORDERED_CONFIRM");
    expect(t1.writeback).toBeUndefined();

    const t2 = await processCustomerTurn({
      shipmentId: "s6",
      conversationId: "c6",
      awb: "DLV_NOTORD",
      reasonCode: "CUSTOMER_REFUSED",
      currentState: t1.nextState,
      currentLanguage: t1.nextLanguage,
      optedOut: false,
      humanTakeover: false,
      context: t1.nextContext,
      customerMessage: "No, nobody ordered it. I never ordered this",
      dryRun: true,
      baseDate,
    });

    expect(t2.nextState).toBe("RTO_CONFIRMED");
    expect(t2.intendedAction?.action).toBe("rto");
    expect(t2.intendedAction?.payload).toEqual({ reason: "not_ordered" });
  });

  it("duplicate message after resolution does not create a second write", async () => {
    const tms = makeMockTms(true);
    const t1 = await processCustomerTurn(
      {
        shipmentId: "s7",
        conversationId: "c7",
        awb: "DLV_DUP",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        currentState: "OPEN",
        currentLanguage: "hinglish",
        optedOut: false,
        humanTakeover: false,
        context: {},
        customerMessage: "kal subah bhej do",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(t1.nextState).toBe("RESOLVED");
    expect(t1.writeback?.status).toBe("CONFIRMED");

    const t2 = await processCustomerTurn(
      {
        shipmentId: "s7",
        conversationId: "c7",
        awb: "DLV_DUP",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        currentState: t1.nextState,
        currentLanguage: t1.nextLanguage,
        optedOut: false,
        humanTakeover: false,
        context: t1.nextContext,
        customerMessage: "kal subah bhej do",
        dryRun: true,
        baseDate,
      },
      { tmsClient: tms }
    );

    expect(t2.nextState).toBe("RESOLVED");
    expect(t2.writeback).toBeUndefined();
  });
});

describe("PII Masking", () => {
  it("masks phone numbers, emails, and OTP-like digits while preserving 6-digit pincode", () => {
    const input =
      "Call me at +91 9876543210 or test@example.com, OTP is 458912, pincode 560038";
    const maskedLlm = maskPiiForLlm(input);
    expect(maskedLlm).not.toContain("9876543210");
    expect(maskedLlm).not.toContain("test@example.com");
    expect(maskedLlm).not.toContain("458912");
    expect(maskedLlm).toContain("560038");

    const maskedLogs = maskPiiForLogs("Flat 302, Shanti Apt, phone 9167021521");
    expect(maskedLogs).not.toContain("9167021521");
    expect(maskedLogs).not.toContain("Flat 302");
  });
});
