import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { TmsAmbiguousError, TmsClient, TmsHttpError } from "./client";
import {
  TmsAddressPayload,
  TmsReattemptPayload,
  TmsShipmentResponse,
  TmsWriteResult,
} from "./types";

export type WritebackAction =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out";

export type WritebackStatusType =
  | "PENDING"
  | "SENT"
  | "CONFIRMED"
  | "AMBIGUOUS"
  | "FAILED";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = sortedKeys.map(
    (k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`
  );
  return `{${entries.join(",")}}`;
}

export function computeIdempotencyKey(
  awb: string,
  action: WritebackAction,
  payload: Record<string, unknown>
): string {
  const material = `${awb}:${action}:${canonicalJson(payload)}`;
  return crypto.createHash("sha256").update(material).digest("hex");
}

export function verifyWriteOnShipment(
  shipment: TmsShipmentResponse,
  action: WritebackAction,
  payload: Record<string, unknown>
): boolean {
  const timeline = shipment.timeline || [];
  const statusUpper = (shipment.status || "").toUpperCase();

  switch (action) {
    case "reattempt": {
      const targetDate = String(payload.date || "");
      const targetSlot = String(payload.slot || "").toLowerCase();
      if (
        shipment.next_attempt &&
        shipment.next_attempt.date === targetDate &&
        (!targetSlot || shipment.next_attempt.slot?.toLowerCase() === targetSlot)
      ) {
        return true;
      }
      return timeline.some((t) => {
        const ev = (t.event || "").toUpperCase();
        const detailStr = JSON.stringify(t.detail ?? "");
        return (
          (ev.includes("REATTEMPT") || ev.includes("RESCHEDULE")) &&
          (!targetDate || detailStr.includes(targetDate))
        );
      });
    }
    case "address_update": {
      const targetPin = String(payload.pincode || "");
      const targetLine1 = String(payload.line1 || "").toLowerCase();
      if (
        shipment.address?.pincode === targetPin &&
        (!targetLine1 ||
          (shipment.address?.line1 || "").toLowerCase() === targetLine1)
      ) {
        return true;
      }
      return timeline.some((t) => {
        const ev = (t.event || "").toUpperCase();
        const detailStr = JSON.stringify(t.detail ?? "");
        return ev.includes("ADDRESS") && (!targetPin || detailStr.includes(targetPin));
      });
    }
    case "prepaid": {
      if ((shipment.payment_mode || "").toLowerCase() === "prepaid") {
        return true;
      }
      return timeline.some((t) => {
        const ev = (t.event || "").toUpperCase();
        return ev.includes("PREPAID") || ev.includes("PAYMENT");
      });
    }
    case "rto": {
      if (statusUpper.includes("RTO")) {
        return true;
      }
      return timeline.some((t) => (t.event || "").toUpperCase().includes("RTO"));
    }
    case "opt_out": {
      if (shipment.opted_out === true) {
        return true;
      }
      return timeline.some((t) => (t.event || "").toUpperCase().includes("OPT_OUT"));
    }
    default:
      return false;
  }
}

export interface WritebackRecord {
  id: string;
  conversationId: string | null;
  awb: string;
  action: string;
  payloadJson: unknown;
  idempotencyKey: string;
  status: WritebackStatusType;
  responseJson: unknown;
  error: string | null;
  attempts: number;
}

export interface WritebackStore {
  findByIdempotencyKey(key: string): Promise<WritebackRecord | null>;
  createPending(data: {
    conversationId?: string | null;
    awb: string;
    action: string;
    payloadJson: Record<string, unknown>;
    idempotencyKey: string;
  }): Promise<WritebackRecord>;
  updateAttempt(
    id: string,
    data: {
      status: WritebackStatusType;
      responseJson?: unknown;
      error?: string | null;
      attempts?: number;
    }
  ): Promise<WritebackRecord>;
  addTimelineEvent(data: {
    shipmentId: string;
    conversationId?: string | null;
    type: string;
    title: string;
    metadataJson?: Record<string, unknown>;
  }): Promise<void>;
}

export const prismaWritebackStore: WritebackStore = {
  async findByIdempotencyKey(key: string) {
    const row = await db.writebackAttempt.findUnique({
      where: { idempotencyKey: key },
    });
    return row as WritebackRecord | null;
  },
  async createPending(data) {
    const row = await db.writebackAttempt.create({
      data: {
        conversationId: data.conversationId ?? null,
        awb: data.awb,
        action: data.action,
        payloadJson: data.payloadJson as Prisma.InputJsonValue,
        idempotencyKey: data.idempotencyKey,
        status: "PENDING",
        attempts: 0,
      },
    });
    return row as WritebackRecord;
  },
  async updateAttempt(id, data) {
    const row = await db.writebackAttempt.update({
      where: { id },
      data: {
        status: data.status,
        responseJson:
          data.responseJson !== undefined
            ? (data.responseJson as Prisma.InputJsonValue)
            : undefined,
        error: data.error !== undefined ? data.error : undefined,
        attempts: data.attempts !== undefined ? data.attempts : undefined,
      },
    });
    return row as WritebackRecord;
  },
  async addTimelineEvent(data) {
    await db.timelineEvent.create({
      data: {
        shipmentId: data.shipmentId,
        conversationId: data.conversationId ?? null,
        type: data.type,
        title: data.title,
        metadataJson: (data.metadataJson ?? {}) as Prisma.InputJsonValue,
      },
    });
  },
};

export interface ExecuteWritebackInput {
  shipmentId: string;
  conversationId?: string | null;
  awb: string;
  action: WritebackAction;
  payload: Record<string, unknown>;
  tmsApiKey?: string;
  dryRun?: boolean;
}

export interface ExecuteWritebackResult {
  status: WritebackStatusType;
  idempotencyKey: string;
  deduplicated: boolean;
  attemptId?: string;
  response?: unknown;
  error?: string;
}

export async function executeIdempotentWriteback(
  input: ExecuteWritebackInput,
  deps?: {
    tmsClient?: Pick<
      TmsClient,
      | "scheduleReattempt"
      | "updateAddress"
      | "switchToPrepaid"
      | "confirmRto"
      | "optOut"
      | "getShipment"
    >;
    store?: WritebackStore;
  }
): Promise<ExecuteWritebackResult> {
  const idempotencyKey = computeIdempotencyKey(
    input.awb,
    input.action,
    input.payload
  );

  if (input.dryRun) {
    return {
      status: "CONFIRMED",
      idempotencyKey,
      deduplicated: false,
      response: { dryRun: true, action: input.action, payload: input.payload },
    };
  }

  const store = deps?.store ?? prismaWritebackStore;
  const client =
    deps?.tmsClient ??
    new TmsClient({ apiKey: input.tmsApiKey ?? process.env.TMS_API_KEY });

  let record = await store.findByIdempotencyKey(idempotencyKey);

  if (record?.status === "CONFIRMED") {
    return {
      status: "CONFIRMED",
      idempotencyKey,
      deduplicated: true,
      attemptId: record.id,
      response: record.responseJson,
    };
  }

  if (!record) {
    try {
      record = await store.createPending({
        conversationId: input.conversationId ?? null,
        awb: input.awb,
        action: input.action,
        payloadJson: input.payload,
        idempotencyKey,
      });
    } catch (err) {
      // Handle concurrent duplicate request hitting unique constraint on idempotencyKey
      const existing = await store.findByIdempotencyKey(idempotencyKey);
      if (existing) {
        if (existing.status === "CONFIRMED") {
          return {
            status: "CONFIRMED",
            idempotencyKey,
            deduplicated: true,
            attemptId: existing.id,
            response: existing.responseJson,
          };
        }
        if (existing.status === "PENDING" || existing.status === "SENT") {
          return {
            status: existing.status,
            idempotencyKey,
            deduplicated: true,
            attemptId: existing.id,
          };
        }
        record = existing;
      } else {
        throw err;
      }
    }
  }

  const nextAttempts = (record.attempts ?? 0) + 1;

  await store.addTimelineEvent({
    shipmentId: input.shipmentId,
    conversationId: input.conversationId ?? null,
    type: "WRITEBACK_ATTEMPTED",
    title: `Write-back attempted: ${input.action}`,
    metadataJson: {
      action: input.action,
      idempotencyKeyShort: idempotencyKey.slice(0, 12),
      attempt: nextAttempts,
      payload: input.payload,
    },
  });

  await store.updateAttempt(record.id, {
    status: "SENT",
    attempts: nextAttempts,
  });

  const dispatchWrite = async (): Promise<TmsWriteResult> => {
    switch (input.action) {
      case "reattempt":
        return client.scheduleReattempt(
          input.awb,
          input.payload as unknown as TmsReattemptPayload,
          idempotencyKey
        );
      case "address_update":
        return client.updateAddress(
          input.awb,
          input.payload as unknown as TmsAddressPayload,
          idempotencyKey
        );
      case "prepaid":
        return client.switchToPrepaid(input.awb, idempotencyKey);
      case "rto":
        return client.confirmRto(
          input.awb,
          String(input.payload.reason || "customer_refused"),
          idempotencyKey
        );
      case "opt_out":
        return client.optOut(input.awb, idempotencyKey);
    }
  };

  try {
    const res = await dispatchWrite();
    await store.updateAttempt(record.id, {
      status: "CONFIRMED",
      responseJson: res.data,
      error: null,
      attempts: nextAttempts,
    });
    await store.addTimelineEvent({
      shipmentId: input.shipmentId,
      conversationId: input.conversationId ?? null,
      type: "WRITEBACK_CONFIRMED",
      title: `Write-back confirmed: ${input.action}`,
      metadataJson: {
        action: input.action,
        idempotencyKeyShort: idempotencyKey.slice(0, 12),
      },
    });
    return {
      status: "CONFIRMED",
      idempotencyKey,
      deduplicated: false,
      attemptId: record.id,
      response: res.data,
    };
  } catch (err) {
    // Non-retryable 4xx validation errors fail cleanly
    if (err instanceof TmsHttpError && err.status >= 400 && err.status < 500 && err.status !== 429) {
      await store.updateAttempt(record.id, {
        status: "FAILED",
        responseJson: err.body ?? null,
        error: err.message,
        attempts: nextAttempts,
      });
      await store.addTimelineEvent({
        shipmentId: input.shipmentId,
        conversationId: input.conversationId ?? null,
        type: "WRITEBACK_FAILED",
        title: `Write-back failed (${err.status}): ${input.action}`,
        metadataJson: {
          action: input.action,
          idempotencyKeyShort: idempotencyKey.slice(0, 12),
          error: err.message,
        },
      });
      return {
        status: "FAILED",
        idempotencyKey,
        deduplicated: false,
        attemptId: record.id,
        error: err.message,
      };
    }

    // Ambiguous outcome (lost response, timeout, 5xx after retries): verify via GET /v1/shipments/{awb}
    if (err instanceof TmsAmbiguousError || err instanceof Error) {
      try {
        const shipment = await client.getShipment(input.awb);
        if (verifyWriteOnShipment(shipment, input.action, input.payload)) {
          await store.updateAttempt(record.id, {
            status: "CONFIRMED",
            responseJson: { verifiedViaShipmentGet: true, shipment },
            error: null,
            attempts: nextAttempts,
          });
          await store.addTimelineEvent({
            shipmentId: input.shipmentId,
            conversationId: input.conversationId ?? null,
            type: "WRITEBACK_CONFIRMED",
            title: `Write-back confirmed via shipment verification: ${input.action}`,
            metadataJson: {
              action: input.action,
              idempotencyKeyShort: idempotencyKey.slice(0, 12),
              verifiedViaGet: true,
            },
          });
          return {
            status: "CONFIRMED",
            idempotencyKey,
            deduplicated: false,
            attemptId: record.id,
            response: { verifiedViaShipmentGet: true },
          };
        }
      } catch {
        // Verification lookup also failed; keep as AMBIGUOUS
      }

      const msg = err instanceof Error ? err.message : "Ambiguous write-back error";
      await store.updateAttempt(record.id, {
        status: "AMBIGUOUS",
        error: msg,
        attempts: nextAttempts,
      });
      await store.addTimelineEvent({
        shipmentId: input.shipmentId,
        conversationId: input.conversationId ?? null,
        type: "WRITEBACK_AMBIGUOUS",
        title: `Write-back ambiguous: ${input.action}`,
        metadataJson: {
          action: input.action,
          idempotencyKeyShort: idempotencyKey.slice(0, 12),
          error: msg,
        },
      });
      return {
        status: "AMBIGUOUS",
        idempotencyKey,
        deduplicated: false,
        attemptId: record.id,
        error: msg,
      };
    }

    throw err;
  }
}
