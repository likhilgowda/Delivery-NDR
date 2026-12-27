import crypto from "crypto";

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export type SleepFn = (ms: number) => Promise<void>;

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class TokenBucketRateLimiter {
  private readonly capacity: number;
  private readonly refillRatePerMs: number;
  private readonly buckets = new Map<string, Bucket>();
  private readonly nowFn: () => number;
  private readonly sleepFn: SleepFn;

  constructor(
    requestsPerMinute = 25,
    options?: { nowFn?: () => number; sleepFn?: SleepFn }
  ) {
    this.capacity = requestsPerMinute;
    this.refillRatePerMs = requestsPerMinute / 60_000;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.sleepFn = options?.sleepFn ?? defaultSleep;
  }

  private getKeyId(apiKey: string): string {
    return crypto.createHash("sha256").update(apiKey || "anon").digest("hex").slice(0, 16);
  }

  private refill(bucket: Bucket, now: number): void {
    const elapsed = Math.max(0, now - bucket.lastRefillMs);
    const added = elapsed * this.refillRatePerMs;
    bucket.tokens = Math.min(this.capacity, bucket.tokens + added);
    bucket.lastRefillMs = now;
  }

  async acquire(apiKey: string): Promise<void> {
    const keyId = this.getKeyId(apiKey);

    while (true) {
      const now = this.nowFn();
      let bucket = this.buckets.get(keyId);
      if (!bucket) {
        bucket = { tokens: this.capacity, lastRefillMs: now };
        this.buckets.set(keyId, bucket);
      } else {
        this.refill(bucket, now);
      }

      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return;
      }

      const missing = 1 - bucket.tokens;
      const waitMs = Math.max(50, Math.ceil(missing / this.refillRatePerMs));
      await this.sleepFn(waitMs);
    }
  }
}

export const sharedTmsRateLimiter = new TokenBucketRateLimiter(25);
