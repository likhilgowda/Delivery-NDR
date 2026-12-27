import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockState = vi.hoisted(() => ({
  conversations: new Map<string, any>(),
  shipments: new Map<string, any>(),
  messages: [] as any[],
  timelines: [] as any[],
  seq: 1,
}));

vi.mock("@/lib/db", () => {
  const dbMock = {
    shipment: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = mockState.shipments.get(where.awb);
        if (existing) {
          const updated = { ...existing, ...update, updatedAt: new Date() };
          mockState.shipments.set(where.awb, updated);
          return updated;
        }
        const created = {
          id: `ship_${mockState.seq++}`,
          ...create,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockState.shipments.set(where.awb, created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const [k, s] of mockState.shipments.entries()) {
          if (s.id === where.id) {
            const updated = { ...s, ...data };
            mockState.shipments.set(k, updated);
            return updated;
          }
        }
        return null;
      }),
    },
    conversation: {
      findFirst: vi.fn(async ({ where }: any) => {
        for (const c of mockState.conversations.values()) {
          if (c.awb === where.awb && c.isActive === where.isActive) {
            return {
              ...c,
              shipment: mockState.shipments.get(c.awb),
              messages: mockState.messages.filter((m) => m.conversationId === c.id),
            };
          }
        }
        return null;
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const c = mockState.conversations.get(where.id);
        if (!c) return null;
        return {
          ...c,
          shipment: mockState.shipments.get(c.awb),
        };
      }),
      findMany: vi.fn(async ({ where }: any) => {
        const results: any[] = [];
        for (const c of mockState.conversations.values()) {
          if (where.optedOut !== undefined && c.optedOut !== where.optedOut) continue;
          if (where.reminderSentAt === null && c.reminderSentAt !== null) continue;
          if (where.resolvedAt === null && c.resolvedAt !== null) continue;
          if (where.state?.notIn && where.state.notIn.includes(c.state)) continue;
          const hasCustMsg = mockState.messages.some(
            (m) => m.conversationId === c.id && m.sender === "customer"
          );
          if (where.messages?.none?.sender === "customer" && hasCustMsg) continue;
          results.push({ ...c, shipment: mockState.shipments.get(c.awb) });
        }
        return results;
      }),
      create: vi.fn(async ({ data }: any) => {
        const id = `conv_${mockState.seq++}`;
        const conv = {
          id,
          shipmentId: data.shipmentId,
          awb: data.awb,
          status: data.status,
          state: data.state,
          language: data.language,
          outcome: null,
          humanTakeover: false,
          reminderSentAt: null,
          optedOut: false,
          resolvedAt: null,
          tmsKeyHash: data.tmsKeyHash ?? null,
          encryptedTmsKey: data.encryptedTmsKey ?? null,
          contextJson: data.contextJson ?? {},
          isActive: true,
          createdAt: new Date(Date.now() - 200 * 60_000),
          updatedAt: new Date(),
        };
        mockState.conversations.set(id, conv);
        if (data.messages?.create) {
          const msg = {
            id: `msg_${mockState.seq++}`,
            conversationId: id,
            ...data.messages.create,
            createdAt: new Date(),
          };
          mockState.messages.push(msg);
        }
        return {
          ...conv,
          shipment: mockState.shipments.get(conv.awb),
          messages: mockState.messages.filter((m) => m.conversationId === id),
        };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const c = mockState.conversations.get(where.id);
        const updated = { ...c, ...data, updatedAt: new Date() };
        mockState.conversations.set(where.id, updated);
        return updated;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const c = mockState.conversations.get(where.id);
        if (!c) return { count: 0 };
        if (where.reminderSentAt === null && c.reminderSentAt !== null) {
          return { count: 0 };
        }
        if (where.optedOut !== undefined && c.optedOut !== where.optedOut) {
          return { count: 0 };
        }
        mockState.conversations.set(where.id, { ...c, ...data });
        return { count: 1 };
      }),
    },
    message: {
      create: vi.fn(async ({ data }: any) => {
        const msg = {
          id: `msg_${mockState.seq++}`,
          ...data,
          createdAt: new Date(),
        };
        mockState.messages.push(msg);
        return msg;
      }),
    },
    timelineEvent: {
      create: vi.fn(async ({ data }: any) => {
        mockState.timelines.push(data);
        return data;
      }),
      createMany: vi.fn(async ({ data }: any) => {
        mockState.timelines.push(...data);
        return { count: data.length };
      }),
    },
    writebackAttempt: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: "wb_1", ...data, attempts: 0 })),
      update: vi.fn(async ({ data }: any) => ({ id: "wb_1", ...data })),
    },
  };

  return {
    db: dbMock,
    isDatabaseConfigured: () => true,
  };
});

import { POST as evalCreatePost } from "@/app/api/eval/conversations/route";
import { POST as evalMsgPost } from "@/app/api/eval/conversations/[id]/messages/route";
import { POST as remindersPost } from "@/app/api/reminders/run/route";

describe("Eval Hooks & Reminder Cron", () => {
  beforeEach(() => {
    mockState.conversations.clear();
    mockState.shipments.clear();
    mockState.messages.length = 0;
    mockState.timelines.length = 0;
    process.env.ENABLE_EVAL_HOOKS = "true";
    process.env.CRON_SECRET = "test-cron-secret";
    delete process.env.GROQ_API_KEY;
  });

  it("returns exact eval hook response shapes and respects ENABLE_EVAL_HOOKS", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v1/ndr?awb=")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                ndr_id: "NDR999",
                awb: "DLV_EVAL_1",
                brand: "boAt",
                reason_code: "COD_NOT_READY",
                customer: { name: "Rohan", phone: "9876543210", preferred_language: "en" },
                address: { line1: "10 MG Road", city: "Bengaluru", pincode: "560001" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/payment-mode")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    });

    const createReq = new NextRequest("http://localhost:3000/api/eval/conversations", {
      method: "POST",
      body: JSON.stringify({ awb: "DLV_EVAL_1", tms_api_key: "secret-eval-key" }),
    });
    const createRes = await evalCreatePost(createReq);
    expect(createRes.status).toBe(200);
    const createJson = await createRes.json();

    expect(typeof createJson.conversation_id).toBe("string");
    expect(Array.isArray(createJson.messages)).toBe(true);
    expect(createJson.messages.length).toBe(1);
    expect(typeof createJson.messages[0].text).toBe("string");

    const msgReq = new NextRequest(
      `http://localhost:3000/api/eval/conversations/${createJson.conversation_id}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ text: "I want to pay online via UPI prepaid" }),
      }
    );
    const msgRes = await evalMsgPost(msgReq, {
      params: { id: createJson.conversation_id },
    });
    expect(msgRes.status).toBe(200);
    const msgJson = await msgRes.json();

    expect(Array.isArray(msgJson.messages)).toBe(true);
    expect(msgJson.messages.length).toBe(1);
    expect(msgJson.messages[0].text.toLowerCase()).toContain("prepaid");

    // Disabled eval hooks return 404
    process.env.ENABLE_EVAL_HOOKS = "false";
    const disabledRes = await evalCreatePost(createReq);
    expect(disabledRes.status).toBe(404);

    fetchSpy.mockRestore();
  });

  it("sends reminder only once when cron runs twice and skips opted-out conversations", async () => {
    await (await import("@/lib/db")).db.shipment.upsert({
      where: { awb: "DLV_REM_1" },
      create: {
        awb: "DLV_REM_1",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        language: "en",
        brandName: "Wakefit",
        status: "NDR",
        rawJson: {},
      },
      update: {},
    });
    await (await import("@/lib/db")).db.conversation.create({
      data: {
        shipmentId: "ship_1",
        awb: "DLV_REM_1",
        status: "OPEN",
        state: "OPEN",
        language: "en",
        contextJson: {},
        messages: {
          create: { sender: "agent", text: "Opening message", language: "en" },
        },
      },
    });

    // Opted-out conversation must NOT receive reminder
    await (await import("@/lib/db")).db.shipment.upsert({
      where: { awb: "DLV_REM_OPT" },
      create: {
        awb: "DLV_REM_OPT",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        language: "en",
        brandName: "Plum",
        status: "OPTED_OUT",
        rawJson: {},
      },
      update: {},
    });
    const optConv = await (await import("@/lib/db")).db.conversation.create({
      data: {
        shipmentId: "ship_2",
        awb: "DLV_REM_OPT",
        status: "OPTED_OUT",
        state: "OPTED_OUT",
        language: "en",
        contextJson: {},
      },
    });
    await (await import("@/lib/db")).db.conversation.update({
      where: { id: optConv.id },
      data: { optedOut: true },
    });

    const req1 = new NextRequest("http://localhost:3000/api/reminders/run", {
      method: "POST",
      headers: { Authorization: "Bearer test-cron-secret" },
    });
    const res1 = await remindersPost(req1);
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.remindersSent).toBe(1);

    // Second run must send 0 reminders
    const req2 = new NextRequest("http://localhost:3000/api/reminders/run", {
      method: "POST",
      headers: { Authorization: "Bearer test-cron-secret" },
    });
    const res2 = await remindersPost(req2);
    const json2 = await res2.json();
    expect(json2.remindersSent).toBe(0);
  });
});
