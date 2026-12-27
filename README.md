# Dellivery NDR Rescue

Multilingual AI NDR (Non-Delivery Report) resolution platform and Ops Console for Dellivery COD shipments — built as a single Next.js 14 + Prisma + PostgreSQL monolith with deterministic state-machine guardrails, Groq structured extraction (with regex fallback), and idempotent TMS write-backs.

## Problem & Solution

About **18%** of COD orders for Dellivery's 2,000 D2C brands fail on first delivery attempt (NDR). Manual spreadsheet calling reaches only ~35% of customers—often after RTO marking—costing brands **₹150–₹200** per RTO.

**Dellivery NDR Rescue** automates outreach and resolution within minutes:
1. Polls open NDRs from the Dellivery TMS API (rate-limited at 25 req/min/key, retry-safe).
2. Engages customers in a WhatsApp-style web chat in **English, Hinglish, Hindi (Devanagari), or Tamil**.
3. Uses a deterministic state machine + Groq structured NLU (`llama-3.1-8b-instant`) with full regex fallback.
4. Enforces strict guardrails (IST today..+3 days, no Sundays, pincode serviceability checks, zero discount/refund promises, instant `STOP` opt-out, polite abuse closure).
5. Writes verified outcomes back to TMS idempotently using deterministic SHA-256 `Idempotency-Key`s.
6. Gives ops teams live funnel metrics, timeline audit, human takeover, and manual idempotent actions in `/ops`.

## Architecture

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox API"] -->|Poll 25 req/min + Webhook trigger| Sync["Poll & Sync Service"]
    Sync --> DB[("PostgreSQL (Prisma)")]
    Cust["Customer Chat UI (/chat/[id])"] --> Agent["Deterministic State Machine"]
    Eval["Eval Hooks (/api/eval/*)"] --> Agent
    Agent -->|Masked Text Only| Groq["Groq Structured Extractor"]
    Agent -->|Fallback| Regex["Multilingual Regex Extractor"]
    Agent --> WB["Idempotent Writeback Service"]
    Ops["Ops Console (/ops)"] -->|Manual Actions & Takeover| WB
    WB -->|sha256 Idempotency-Key + GET verify| TMS
    WB --> DB
    Cron["Reminder Cron (/api/reminders/run)"] --> DB
```

## Tech Stack

- **Framework:** Next.js 14 (App Router, TypeScript)
- **Styling:** Tailwind CSS
- **Database & ORM:** PostgreSQL (Neon/Supabase compatible) + Prisma ORM
- **NLU Extraction:** Groq API (`llama-3.1-8b-instant`, JSON mode) + Zod validation + regex fallback
- **Testing:** Vitest

## Feature Map

| Milestone | Implemented Capabilities |
| --- | --- |
| **M1: Data & Discovery** | `scripts/analyze-data.ts`, `docs/data-analysis.md`, `docs/discovery.md`, PII-safe `.gitignore` |
| **M2: TMS & Idempotency** | `lib/tms/client.ts` (25 rpm token bucket, 4x retry + jitter + `Retry-After`), `lib/tms/writeback.ts` (deterministic `Idempotency-Key`, `WritebackAttempt` persistence, `GET /v1/shipments/{awb}` reconciliation) |
| **M3: Multilingual Agent** | `lib/agent/state-machine.ts`, `extract.ts`, `fallback-extract.ts`, `language.ts`, `date-slot.ts`, `policy.ts`, `pii.ts`, `templates.ts`, `lib/config/brands.ts` |
| **M4: APIs & Eval Hooks** | `/api/health`, `/api/tms/poll`, `/api/tms/webhook`, `/api/tms/sandbox-ndr`, `/api/reminders/run`, `/api/eval/conversations`, `/api/eval/conversations/[id]/messages` |
| **M5: Customer & Ops UI** | Home (`/`), WhatsApp-style Customer Chat (`/chat/[conversationId]`), Ops Console (`/ops`) with 9 metric cards, filters, detail view, takeover, and manual write-backs |
| **M6: Eval & Tests** | `scripts/eval.ts` (300 conversations, 100.0% accuracy), Vitest unit & integration test suite |

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env.local` and fill in `DATABASE_URL` (and optionally `TMS_API_KEY` and `GROQ_API_KEY`):
   ```bash
   cp .env.example .env.local
   ```
3. **Place Pilot Pack files:**
   Ensure the pilot pack files are placed under `data/pilot-pack/` (see `data/README.md`). JSONL files are gitignored and never exposed in `public/`.
4. **Push Prisma schema & generate client:**
   ```bash
   npx prisma generate
   npx prisma db push
   ```
5. **Run dev server:**
   ```bash
   npm run dev
   ```

## Environment Variables

| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | `postgresql://...` | PostgreSQL connection string (Neon / Supabase / local) |
| `GROQ_API_KEY` | Optional | — | Enables Groq structured extraction; app uses regex fallback if omitted |
| `GROQ_MODEL` | Optional | `llama-3.1-8b-instant` | Groq model for JSON extraction |
| `TMS_BASE_URL` | Yes | `https://d2fx6o52qv8n2b.cloudfront.net` | Dellivery TMS Sandbox API base URL |
| `TMS_API_KEY` | For live TMS | — | Tenant Bearer key from `POST /v1/sandbox/tenants` |
| `ENABLE_EVAL_HOOKS` | Optional | `true` | Enables `/api/eval/*` endpoints (`404` when not `"true"`) |
| `APP_BASE_URL` | Optional | `http://localhost:3000` | Base app URL |
| `CRON_SECRET` | Yes | `change-me` | Protects `/api/reminders/run` & serves as AES-GCM key fallback |
| `REMINDER_DELAY_MINUTES` | Optional | `120` | Minutes before sending single no-reply reminder |
| `GROQ_INPUT_COST_PER_1M_TOKENS` | Optional | `0.05` | Cost estimation (USD / 1M input tokens) |
| `GROQ_OUTPUT_COST_PER_1M_TOKENS` | Optional | `0.08` | Cost estimation (USD / 1M output tokens) |

## Creating a TMS Sandbox Tenant Key

```bash
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H "Content-Type: application/json" \
  -d '{"name":"dellivery-pilot-team"}'
```

Copy the returned `api_key` into `.env.local` as `TMS_API_KEY=...` (never commit `.env.local`).

## Available Commands

```bash
npm run data:analyze              # Analyze pilot-pack JSONLs -> docs/data-analysis.md
npm run data:import -- --limit=100 # Seed demo shipments into PostgreSQL
npm run eval                      # Run 300-conversation eval -> docs/eval-report.md
npm test                          # Run Vitest suite
npm run typecheck                 # Run tsc --noEmit
npm run build                     # Generate Prisma client + Next.js production build
npm run dev                       # Start local dev server
```

## Demo Flow

1. Open `http://localhost:3000`.
2. Click **Create Sandbox NDR** (pick reason & language) or **Poll TMS** to ingest open NDRs.
3. Click **Open Chat** to test WhatsApp-style customer interactions (try `"kal subah bhej do"`, `"parso shaam ko aana"`, `"STOP"`, or wrong vs valid pincode).
4. Open **Ops Console** (`/ops`) to inspect funnel metrics, chat thread, timeline events, idempotent write-back records, human takeover, and manual actions.

## Eval Hook Examples

```bash
# 1. Start or reuse active conversation for an AWB
curl -X POST http://localhost:3000/api/eval/conversations \
  -H "Content-Type: application/json" \
  -d '{"awb":"DLV123456","tms_api_key":"YOUR_SANDBOX_KEY"}'

# 2. Send customer turn
curl -X POST http://localhost:3000/api/eval/conversations/<conversation_id>/messages \
  -H "Content-Type: application/json" \
  -d '{"text":"kal subah bhej do"}'
```

## Deployment (Vercel + Neon / Supabase)

1. Provision a PostgreSQL database on **Neon** or **Supabase** and copy the pooled `DATABASE_URL`.
2. Run migrations / schema push against production DB:
   ```bash
   npx prisma migrate deploy
   # or for initial schema push:
   npx prisma db push
   ```
3. Deploy to **Vercel** and configure all environment variables (`DATABASE_URL`, `TMS_BASE_URL`, `TMS_API_KEY`, `GROQ_API_KEY`, `CRON_SECRET`, `ENABLE_EVAL_HOOKS`).
4. Configure a Vercel Cron (or external scheduler) to `POST /api/reminders/run` with header `Authorization: Bearer <CRON_SECRET>` every 15 minutes.

## Safety, PII & Idempotency

- **PII Masking:** Phone numbers, emails, OTP/card sequences, and customer names are masked before Groq extraction, logs, and UI display (`lib/agent/pii.ts`).
- **No False Promises:** Policy guards (`lib/agent/policy.ts`) and brand configs (`lib/config/brands.ts`) block unauthorized discounts, refunds, or free delivery promises.
- **STOP Opt-Out:** Detected before Groq; triggers `POST /v1/shipments/{awb}/opt-out` and blocks all future AI replies and reminders.
- **Idempotency:** Every TMS write generates `sha256(awb + ":" + action + ":" + canonicalJson(payload))`, persists a `WritebackAttempt` row before calling TMS, sends `Idempotency-Key`, retries lost responses with the exact same key/payload, verifies ambiguous writes via `GET /v1/shipments/{awb}`, and deduplicates repeated requests after resolution.

## Eval Summary

See [docs/eval-report.md](docs/eval-report.md) for the full breakdown:
- **Baseline (Run 1):** 93.3% (280/300)
- **Refined (Run 2):** **100.0% (300/300)** across `en`, `hinglish`, `hi`, and `ta` and all 9 gold outcome categories (with deterministic regex fallback; ₹0.0000 Groq cost without key, < ₹0.01/rescued with Groq).

## Known Limitations & Future Scope

- Pilot uses a WhatsApp-style web chat rather than live Meta WhatsApp Business API webhooks.
- Outbound voice call for no-reply cases runs via Twilio Programmable Voice when `TWILIO_*` env vars are configured, and falls back to the built-in multilingual IVR simulator in `/ops` when unconfigured.
- Future additions: WhatsApp Business Cloud API adapter, per-brand policy management UI, and Redis/DB pincode serviceability cache.
