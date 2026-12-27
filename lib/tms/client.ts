import {
  TmsAddressPayload,
  TmsNdrEvent,
  TmsNdrListResponse,
  TmsPincodeResponse,
  TmsReattemptPayload,
  TmsSandboxNdrPayload,
  TmsSandboxTenantResponse,
  TmsShipmentResponse,
  TmsWriteResult,
} from "./types";
import { sharedTmsRateLimiter, SleepFn, TokenBucketRateLimiter } from "./rate-limit";

export class TmsHttpError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, body?: unknown, retryAfterMs?: number) {
    super(message);
    this.name = "TmsHttpError";
    this.status = status;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

export class TmsAmbiguousError extends Error {
  readonly causeError: unknown;

  constructor(message: string, causeError?: unknown) {
    super(message);
    this.name = "TmsAmbiguousError";
    this.causeError = causeError;
  }
}

export interface TmsClientOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  rateLimiter?: TokenBucketRateLimiter;
  fetchFn?: typeof fetch;
  sleepFn?: SleepFn;
}

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export class TmsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly rateLimiter: TokenBucketRateLimiter;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: SleepFn;

  constructor(options?: TmsClientOptions) {
    this.baseUrl = (
      options?.baseUrl ||
      process.env.TMS_BASE_URL ||
      "https://d2fx6o52qv8n2b.cloudfront.net"
    ).replace(/\/+$/, "");
    this.apiKey = options?.apiKey ?? process.env.TMS_API_KEY ?? "";
    this.timeoutMs = options?.timeoutMs ?? 8000;
    this.maxAttempts = options?.maxAttempts ?? 4;
    this.rateLimiter = options?.rateLimiter ?? sharedTmsRateLimiter;
    this.fetchFn = options?.fetchFn ?? fetch;
    this.sleepFn = options?.sleepFn ?? defaultSleep;
  }

  private assertKey(): void {
    if (!this.apiKey) {
      throw new Error(
        "TMS_API_KEY is missing. Set TMS_API_KEY in .env.local or provide a tenant API key."
      );
    }
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    options?: {
      body?: unknown;
      idempotencyKey?: string;
      skipAuth?: boolean;
      isWrite?: boolean;
    }
  ): Promise<{ status: number; data: T }> {
    if (!options?.skipAuth) {
      this.assertKey();
    }

    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      await this.rateLimiter.acquire(options?.skipAuth ? "public" : this.apiKey);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const headers: Record<string, string> = {
          Accept: "application/json",
        };
        if (!options?.skipAuth) {
          headers["Authorization"] = `Bearer ${this.apiKey}`;
        }
        if (options?.body !== undefined) {
          headers["Content-Type"] = "application/json";
        }
        if (options?.idempotencyKey) {
          headers["Idempotency-Key"] = options.idempotencyKey;
        }

        const res = await this.fetchFn(url, {
          method,
          headers,
          body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });

        clearTimeout(timer);

        const rawText = await res.text();
        let parsed: unknown = {};
        if (rawText) {
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = { raw: rawText };
          }
        }

        if (res.ok) {
          return { status: res.status, data: parsed as T };
        }

        const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
        const err = new TmsHttpError(
          `TMS ${method} ${path} failed with HTTP ${res.status}`,
          res.status,
          parsed,
          retryAfterMs
        );

        // Never retry normal 4xx validation/auth errors (except 429)
        if (!isRetryableStatus(res.status)) {
          throw err;
        }

        lastError = err;
        if (attempt < this.maxAttempts) {
          const baseBackoff = Math.min(8000, 300 * Math.pow(2, attempt - 1));
          const jitter = Math.floor(Math.random() * 250);
          const delayMs = retryAfterMs !== undefined ? retryAfterMs + jitter : baseBackoff + jitter;
          await this.sleepFn(delayMs);
        }
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof TmsHttpError && !isRetryableStatus(err.status)) {
          throw err;
        }
        lastError = err;
        if (attempt < this.maxAttempts) {
          const baseBackoff = Math.min(8000, 300 * Math.pow(2, attempt - 1));
          const jitter = Math.floor(Math.random() * 250);
          await this.sleepFn(baseBackoff + jitter);
        }
      }
    }

    if (options?.isWrite) {
      throw new TmsAmbiguousError(
        `TMS write ${method} ${path} remained ambiguous after ${this.maxAttempts} attempts`,
        lastError
      );
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`TMS ${method} ${path} failed after ${this.maxAttempts} attempts`);
  }

  async createTenant(name: string): Promise<TmsSandboxTenantResponse> {
    const { data } = await this.request<TmsSandboxTenantResponse>(
      "POST",
      "/v1/sandbox/tenants",
      { body: { name }, skipAuth: true }
    );
    return data;
  }

  async listNdrs(
    status: "open" | "closed" = "open",
    page = 1,
    perPage = 50
  ): Promise<TmsNdrListResponse> {
    const { data } = await this.request<Record<string, unknown>>(
      "GET",
      `/v1/ndr?status=${encodeURIComponent(status)}&page=${page}&per_page=${perPage}`
    );
    const items = (data.data || data.items || data.ndrs || []) as TmsNdrEvent[];
    const nextPage =
      data.next_page === undefined
        ? null
        : (data.next_page as number | null);
    return {
      data: items,
      page: Number(data.page ?? page),
      per_page: Number(data.per_page ?? perPage),
      total: typeof data.total === "number" ? data.total : undefined,
      next_page: nextPage,
    };
  }

  async listAllOpenNdrs(): Promise<TmsNdrEvent[]> {
    const all: TmsNdrEvent[] = [];
    let page: number | null = 1;
    let safety = 0;

    while (page !== null && safety < 200) {
      safety++;
      const res = await this.listNdrs("open", page, 50);
      all.push(...res.data);
      page = res.next_page;
    }

    return all;
  }

  async getNdrByAwb(awb: string): Promise<TmsNdrEvent | null> {
    const { data } = await this.request<Record<string, unknown>>(
      "GET",
      `/v1/ndr?awb=${encodeURIComponent(awb)}`
    );
    if (Array.isArray(data.data)) {
      return (data.data[0] as TmsNdrEvent | undefined) ?? null;
    }
    if (Array.isArray(data.items)) {
      return (data.items[0] as TmsNdrEvent | undefined) ?? null;
    }
    if (data && typeof data === "object" && "awb" in data) {
      return data as unknown as TmsNdrEvent;
    }
    return null;
  }

  async getShipment(awb: string): Promise<TmsShipmentResponse> {
    const { data } = await this.request<TmsShipmentResponse>(
      "GET",
      `/v1/shipments/${encodeURIComponent(awb)}`
    );
    return data;
  }

  async scheduleReattempt(
    awb: string,
    payload: TmsReattemptPayload,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const { status, data } = await this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      { body: payload, idempotencyKey, isWrite: true }
    );
    return { ok: true, status, data };
  }

  async updateAddress(
    awb: string,
    payload: TmsAddressPayload,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const { status, data } = await this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      { body: payload, idempotencyKey, isWrite: true }
    );
    return { ok: true, status, data };
  }

  async switchToPrepaid(
    awb: string,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const { status, data } = await this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      { body: { mode: "prepaid" }, idempotencyKey, isWrite: true }
    );
    return { ok: true, status, data };
  }

  async confirmRto(
    awb: string,
    reason: string,
    idempotencyKey: string
  ): Promise<TmsWriteResult> {
    const { status, data } = await this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      { body: { reason }, idempotencyKey, isWrite: true }
    );
    return { ok: true, status, data };
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    const { status, data } = await this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      { body: {}, idempotencyKey, isWrite: true }
    );
    return { ok: true, status, data };
  }

  async checkPincode(pincode: string): Promise<TmsPincodeResponse> {
    const { data } = await this.request<TmsPincodeResponse>(
      "GET",
      `/v1/pincodes/${encodeURIComponent(pincode)}`
    );
    return data;
  }

  async createSandboxNdr(payload: TmsSandboxNdrPayload): Promise<TmsNdrEvent> {
    const { data } = await this.request<TmsNdrEvent>("POST", "/v1/sandbox/ndr", {
      body: payload,
    });
    return data;
  }

  async registerWebhook(url: string): Promise<Record<string, unknown>> {
    const { data } = await this.request<Record<string, unknown>>("POST", "/v1/webhooks", {
      body: { url },
    });
    return data;
  }
}
