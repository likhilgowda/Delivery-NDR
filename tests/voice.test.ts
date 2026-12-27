import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildTwimlGatherXml,
  buildVoiceScript,
  mapVoiceInputToCustomerMessage,
} from "@/lib/voice/outbound";

const mockVoiceState = vi.hoisted(() => ({
  conversations: new Map<string, any>(),
  shipments: new Map<string, any>(),
  messages: [] as any[],
  timelines: [] as any[],
  voiceCalls: [] as any[],
  seq: 1,
}));

vi.mock("@/lib/db", () => {
  const dbMock = {
    shipment: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = mockVoiceState.shipments.get(where.awb);
        if (existing) {
          const updated = { ...existing, ...update };
          mockVoiceState.shipments.set(where.awb, updated);
          return updated;
        }
        const created = { id: `ship_${mockVoiceState.seq++}`, ...create };
        mockVoiceState.shipments.set(where.awb, created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const [k, s] of mockVoiceState.shipments.entries()) {
          if (s.id === where.id) {
            const updated = { ...s, ...data };
            mockVoiceState.shipments.set(k, updated);
            return updated;
          }
        }
        return null;
      }),
    },
    conversation: {
      findUnique: vi.fn(async ({ where }: any) => {
        const c = mockVoiceState.conversations.get(where.id);
        if (!c) return null;
        return { ...c, shipment: mockVoiceState.shipments.get(c.awb) };
      }),
      findMany: vi.fn(async ({ where }: any) => {
        const out: any[] = [];
        for (const c of mockVoiceState.conversations.values()) {
          if (where.optedOut !== undefined && c.optedOut !== where.optedOut) continue;
          if (where.reminderSentAt?.not === null && c.reminderSentAt === null) continue;
          if (where.voiceCallSentAt === null && c.voiceCallSentAt !== null) continue;
          if (where.resolvedAt === null && c.resolvedAt !== null) continue;
          if (where.state?.notIn && where.state.notIn.includes(c.state)) continue;
          const hasCust = mockVoiceState.messages.some(
            (m) => m.conversationId === c.id && m.sender === "customer"
          );
          if (where.messages?.none?.sender === "customer" && hasCust) continue;
          out.push({ ...c, shipment: mockVoiceState.shipments.get(c.awb) });
        }
        return out;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const c = mockVoiceState.conversations.get(where.id);
        const updated = { ...c, ...data };
        mockVoiceState.conversations.set(where.id, updated);
        return updated;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const c = mockVoiceState.conversations.get(where.id);
        if (!c) return { count: 0 };
        if (where.voiceCallSentAt === null && c.voiceCallSentAt !== null) {
          return { count: 0 };
        }
        if (where.optedOut !== undefined && c.optedOut !== where.optedOut) {
          return { count: 0 };
        }
        mockVoiceState.conversations.set(where.id, { ...c, ...data });
        return { count: 1 };
      }),
    },
    message: {
      create: vi.fn(async ({ data }: any) => {
        const msg = { id: `msg_${mockVoiceState.seq++}`, ...data, createdAt: new Date() };
        mockVoiceState.messages.push(msg);
        return msg;
      }),
    },
    timelineEvent: {
      create: vi.fn(async ({ data }: any) => {
        mockVoiceState.timelines.push(data);
        return data;
      }),
      createMany: vi.fn(async ({ data }: any) => {
        mockVoiceState.timelines.push(...data);
        return { count: data.length };
      }),
    },
    writebackAttempt: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: "wb_v1", ...data, attempts: 0 })),
      update: vi.fn(async ({ data }: any) => ({ id: "wb_v1", ...data })),
    },
    voiceCall: {
      create: vi.fn(async ({ data }: any) => {
        const vc = { id: `vc_${mockVoiceState.seq++}`, ...data, createdAt: new Date() };
        mockVoiceState.voiceCalls.push(vc);
        return vc;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const idx = mockVoiceState.voiceCalls.findIndex((v) => v.id === where.id);
        if (idx >= 0) {
          mockVoiceState.voiceCalls[idx] = { ...mockVoiceState.voiceCalls[idx], ...data };
          return mockVoiceState.voiceCalls[idx];
        }
        return null;
      }),
    },
  };

  return {
    db: dbMock,
    isDatabaseConfigured: () => true,
  };
});

import { POST as voiceCallPost } from "@/app/api/conversations/[id]/voice-call/route";
import { POST as voiceRunPost } from "@/app/api/voice/run/route";
import { POST as voiceWebhookPost } from "@/app/api/voice/webhook/route";

describe("Outbound Voice Call (No-Reply Bonus)", () => {
  beforeEach(() => {
    mockVoiceState.conversations.clear();
    mockVoiceState.shipments.clear();
    mockVoiceState.messages.length = 0;
    mockVoiceState.timelines.length = 0;
    mockVoiceState.voiceCalls.length = 0;
    process.env.CRON_SECRET = "voice-cron-secret";
    process.env.TMS_API_KEY = "tms-voice-test";
    delete process.env.GROQ_API_KEY;
    delete process.env.TWILIO_ACCOUNT_SID;
  });

  it("builds multilingual IVR scripts, TwiML XML, and maps DTMF digits", () => {
    expect(buildVoiceScript({ awb: "DLV1", brand: "boAt", reasonCode: "CUSTOMER_NOT_REACHABLE", language: "hi" })).toContain("1 दबाएं");
    expect(buildVoiceScript({ awb: "DLV1", brand: "boAt", reasonCode: "CUSTOMER_NOT_REACHABLE", language: "ta" })).toContain("1 அழுத்தவும்");
    const twiml = buildTwimlGatherXml({
      scriptText: "Hello",
      language: "en",
      webhookUrl: "https://example.com/api/voice/webhook?conversationId=c1",
    });
    expect(twiml).toContain("<Gather");
    expect(mapVoiceInputToCustomerMessage({ dtmfDigit: "1", language: "hinglish" })).toBe("kal subah bhej do");
    expect(mapVoiceInputToCustomerMessage({ dtmfDigit: "4", language: "hi" })).toBe("ऑनलाइन प्रीपेड भुगतान करना है");
    expect(mapVoiceInputToCustomerMessage({ dtmfDigit: "9", language: "en" })).toBe("STOP");
  });

  it("resolves Hindi DTMF 4 to PREPAID_SWITCHED via voice-call endpoint", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    mockVoiceState.shipments.set("DLV_HI4", {
      id: "s_hi4",
      awb: "DLV_HI4",
      reasonCode: "COD_NOT_READY",
      brandName: "Plum",
      city: "Lucknow",
      rawJson: {},
    });
    mockVoiceState.conversations.set("c_hi4", {
      id: "c_hi4",
      shipmentId: "s_hi4",
      awb: "DLV_HI4",
      status: "OPEN",
      state: "OPEN",
      language: "hi",
      optedOut: false,
      humanTakeover: false,
      reminderSentAt: null,
      voiceCallSentAt: null,
      resolvedAt: null,
      contextJson: {},
    });

    const req = new NextRequest("http://localhost:3000/api/conversations/c_hi4/voice-call", {
      method: "POST",
      body: JSON.stringify({ dtmfDigit: "4" }),
    });
    const res = await voiceCallPost(req, { params: { id: "c_hi4" } });
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.outcome).toBe("PREPAID_SWITCHED");
    fetchSpy.mockRestore();
  });

  it("blocks outbound voice calls for opted-out customers", async () => {
    mockVoiceState.shipments.set("DLV_OPT", {
      id: "s_opt",
      awb: "DLV_OPT",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      brandName: "Plum",
      city: "Delhi",
      rawJson: {},
    });
    mockVoiceState.conversations.set("c_opt", {
      id: "c_opt",
      shipmentId: "s_opt",
      awb: "DLV_OPT",
      status: "OPTED_OUT",
      state: "OPTED_OUT",
      language: "en",
      optedOut: true,
      humanTakeover: false,
      reminderSentAt: new Date(),
      voiceCallSentAt: null,
      resolvedAt: new Date(),
      contextJson: {},
    });

    const req = new NextRequest("http://localhost:3000/api/conversations/c_opt/voice-call", {
      method: "POST",
      body: JSON.stringify({ dtmfDigit: "1" }),
    });
    const res = await voiceCallPost(req, { params: { id: "c_opt" } });
    expect(res.status).toBe(400);
    expect(mockVoiceState.voiceCalls.length).toBe(0);
  });

  it("initiates at most one automated voice call per no-reply conversation", async () => {
    mockVoiceState.shipments.set("DLV_NR", {
      id: "s_nr",
      awb: "DLV_NR",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      brandName: "Wakefit",
      city: "Mumbai",
      rawJson: {},
    });
    mockVoiceState.conversations.set("c_nr", {
      id: "c_nr",
      shipmentId: "s_nr",
      awb: "DLV_NR",
      status: "AWAITING_HUMAN",
      state: "AWAITING_HUMAN",
      language: "hinglish",
      optedOut: false,
      humanTakeover: true,
      reminderSentAt: new Date(),
      voiceCallSentAt: null,
      resolvedAt: null,
      contextJson: {},
    });

    const req1 = new NextRequest("http://localhost:3000/api/voice/run", {
      method: "POST",
      headers: { Authorization: "Bearer voice-cron-secret" },
    });
    const res1 = await voiceRunPost(req1);
    const json1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(json1.callsInitiated).toBe(1);

    const req2 = new NextRequest("http://localhost:3000/api/voice/run", {
      method: "POST",
      headers: { Authorization: "Bearer voice-cron-secret" },
    });
    const res2 = await voiceRunPost(req2);
    const json2 = await res2.json();
    expect(json2.callsInitiated).toBe(0);
  });

  it("processes Twilio voice webhook DTMF 4 (prepaid) and returns TwiML", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    mockVoiceState.shipments.set("DLV_TW", {
      id: "s_tw",
      awb: "DLV_TW",
      reasonCode: "COD_NOT_READY",
      brandName: "boAt",
      city: "Pune",
      rawJson: {},
    });
    mockVoiceState.conversations.set("c_tw", {
      id: "c_tw",
      shipmentId: "s_tw",
      awb: "DLV_TW",
      status: "AWAITING_HUMAN",
      state: "AWAITING_HUMAN",
      language: "en",
      optedOut: false,
      humanTakeover: false,
      reminderSentAt: new Date(),
      voiceCallSentAt: new Date(),
      resolvedAt: null,
      contextJson: {},
    });

    const req = new NextRequest(
      "http://localhost:3000/api/voice/webhook?conversationId=c_tw",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ Digits: "4" }),
      }
    );
    const res = await voiceWebhookPost(req);
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(xml).toContain("<Response>");
    expect(xml.toLowerCase()).toContain("prepaid");
    expect(mockVoiceState.conversations.get("c_tw").outcome).toBe("PREPAID_SWITCHED");

    fetchSpy.mockRestore();
  });
});
