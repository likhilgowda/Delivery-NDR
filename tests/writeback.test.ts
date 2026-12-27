import { describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  computeIdempotencyKey,
  executeIdempotentWriteback,
  WritebackRecord,
  WritebackStore,
} from "@/lib/tms/writeback";
import { TmsAmbiguousError, TmsClient } from "@/lib/tms/client";
import { TokenBucketRateLimiter } from "@/lib/tms/rate-limit";

function createMemoryWritebackStore(): {
  store: WritebackStore;
  records: Map<string, WritebackRecord>;
  timeline: Array<{ type: string; title: string }>;
} {
  const records = new Map<string, WritebackRecord>();
  const timeline: Array<{ type: string; title: string }> = [];
  let seq = 1;

  const store: WritebackStore = {
    async findByIdempotencyKey(key) {
      return records.get(key) ?? null;
    },
    async createPending(data) {
      if (records.has(data.idempotencyKey)) {
        throw new Error("Unique constraint failed on idempotencyKey");
      }
      const rec: WritebackRecord = {
        id: `wb_${seq++}`,
        conversationId: data.conversationId ?? null,
        awb: data.awb,
        action: data.action,
        payloadJson: data.payloadJson,
        idempotencyKey: data.idempotencyKey,
        status: "PENDING",
        responseJson: null,
        error: null,
        attempts: 0,
      };
      records.set(data.idempotencyKey, rec);
      return { ...rec };
    },
    async updateAttempt(id, data) {
      for (const [k, v] of records.entries()) {
        if (v.id === id) {
          const updated: WritebackRecord = {
            ...v,
            status: data.status,
            responseJson:
              data.responseJson !== undefined ? data.responseJson : v.responseJson,
            error: data.error !== undefined ? data.error : v.error,
            attempts: data.attempts !== undefined ? data.attempts : v.attempts,
          };
          records.set(k, updated);
          return { ...updated };
        }
      }
      throw new Error("Attempt not found");
    },
    async addTimelineEvent(data) {
      timeline.push({ type: data.type, title: data.title });
    },
  };

  return { store, records, timeline };
}

describe("Idempotency & TMS Write-back", () => {
  it("computes identical idempotency key regardless of JSON key order", () => {
    const k1 = computeIdempotencyKey("DLV123", "address_update", {
      pincode: "560038",
      city: "Bengaluru",
      line1: "Flat 302",
      landmark: "SBI ATM",
    });
    const k2 = computeIdempotencyKey("DLV123", "address_update", {
      line1: "Flat 302",
      landmark: "SBI ATM",
      city: "Bengaluru",
      pincode: "560038",
    });

    expect(k1).toBe(k2);
    expect(canonicalJson({ b: 2, a: { d: 4, c: 3 } })).toBe(
      '{"a":{"c":3,"d":4},"b":2}'
    );
  });

  it("retries lost responses with the exact same Idempotency-Key and payload", async () => {
    const seenKeys: string[] = [];
    const seenPayloads: string[] = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (_url, init) => {
      callCount++;
      const headers = (init?.headers || {}) as Record<string, string>;
      seenKeys.push(headers["Idempotency-Key"]);
      seenPayloads.push(String(init?.body || ""));
      if (callCount <= 2) {
        return new Response(JSON.stringify({ error: "Internal Server Error" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "test-key",
      maxAttempts: 4,
      rateLimiter: new TokenBucketRateLimiter(1000, { sleepFn: async () => {} }),
      fetchFn: mockFetch,
      sleepFn: async () => {},
    });

    const { store } = createMemoryWritebackStore();
    const res = await executeIdempotentWriteback(
      {
        shipmentId: "ship_1",
        conversationId: "conv_1",
        awb: "DLV100",
        action: "reattempt",
        payload: { date: "2026-12-29", slot: "morning", note: "retry test" },
      },
      { tmsClient: client, store }
    );

    expect(res.status).toBe("CONFIRMED");
    expect(callCount).toBe(3);
    expect(new Set(seenKeys).size).toBe(1);
    expect(new Set(seenPayloads).size).toBe(1);
  });

  it("verifies ambiguous write via GET /v1/shipments/{awb} when response is lost", async () => {
    const { store, timeline } = createMemoryWritebackStore();
    const mockTms = {
      scheduleReattempt: vi.fn().mockRejectedValue(new TmsAmbiguousError("socket hang up")),
      updateAddress: vi.fn(),
      switchToPrepaid: vi.fn(),
      confirmRto: vi.fn(),
      optOut: vi.fn(),
      getShipment: vi.fn().mockResolvedValue({
        awb: "DLV200",
        status: "RESCHEDULED",
        next_attempt: { date: "2026-12-29", slot: "evening" },
        timeline: [],
      }),
    };

    const res = await executeIdempotentWriteback(
      {
        shipmentId: "ship_2",
        conversationId: "conv_2",
        awb: "DLV200",
        action: "reattempt",
        payload: { date: "2026-12-29", slot: "evening" },
      },
      { tmsClient: mockTms, store }
    );

    expect(res.status).toBe("CONFIRMED");
    expect(mockTms.getShipment).toHaveBeenCalledWith("DLV200");
    expect(timeline.some((e) => e.type === "WRITEBACK_CONFIRMED")).toBe(true);
  });

  it("does not call TMS again if same write is already CONFIRMED", async () => {
    const { store } = createMemoryWritebackStore();
    const mockTms = {
      scheduleReattempt: vi.fn().mockResolvedValue({ ok: true, status: 200, data: { ok: true } }),
      updateAddress: vi.fn(),
      switchToPrepaid: vi.fn(),
      confirmRto: vi.fn(),
      optOut: vi.fn(),
      getShipment: vi.fn(),
    };

    const first = await executeIdempotentWriteback(
      {
        shipmentId: "ship_3",
        conversationId: "conv_3",
        awb: "DLV300",
        action: "reattempt",
        payload: { date: "2026-12-29", slot: "morning" },
      },
      { tmsClient: mockTms, store }
    );

    const second = await executeIdempotentWriteback(
      {
        shipmentId: "ship_3",
        conversationId: "conv_3",
        awb: "DLV300",
        action: "reattempt",
        payload: { slot: "morning", date: "2026-12-29" },
      },
      { tmsClient: mockTms, store }
    );

    expect(first.status).toBe("CONFIRMED");
    expect(second.status).toBe("CONFIRMED");
    expect(second.deduplicated).toBe(true);
    expect(mockTms.scheduleReattempt).toHaveBeenCalledTimes(1);
  });
});
