<p align="center">
  <img src="public/logo.png" alt="Dellivery NDR Rescue Logo" width="180" />
</p>

# Dellivery NDR Rescue

Multilingual AI NDR (Non-Delivery Report) resolution platform and Ops Console for Dellivery COD shipments — built as a Next.js 14 + Prisma + Supabase PostgreSQL monolith with deterministic state-machine guardrails, Groq structured extraction (`llama-3.1-8b-instant` + regex fallback), idempotent TMS write-backs, and outbound voice escalation.

![Dellivery NDR Rescue Flow Diagram](docs/architecture-flow.jpg)

## Problem & Solution

About **18%** of COD orders for Dellivery's 2,000 D2C brands fail on first delivery attempt (NDR). Manual spreadsheet calling reaches only ~35% of customers—often after RTO marking—costing brands **₹150–₹200** per RTO.

**Dellivery NDR Rescue** automates outreach and resolution:
1. Polls open NDRs from the Dellivery TMS API (25 req/min/key token bucket, 4x retry/backoff, `next_page` pagination) + webhook trigger.
2. Engages customers in a WhatsApp-style web chat in **English, Hinglish, Hindi (Devanagari), or Tamil**.
3. Runs a deterministic state machine + Groq structured NLU (`llama-3.1-8b-instant`) with full multilingual regex fallback.
4. Enforces strict guardrails (IST today..+3 days, no Sundays, `GET /v1/pincodes/{pincode}` serviceability check, zero discount/refund promises, instant `STOP` opt-out, polite abuse closure).
5. Writes verified outcomes back to TMS idempotently using deterministic SHA-256 `Idempotency-Key`s and `GET /v1/shipments/{awb}` recovery.
6. Escalates no-reply cases via **1 chat reminder** + **1 outbound voice call** (Twilio Programmable Voice + built-in IVR simulator).
7. Provides a live `/ops` console with funnel metrics, filters, timeline/write-back audit, human takeover, and manual actions.

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, Prisma data model, and design trade-offs.

---

## Feature Status

| Area | Feature | Status | Implementation |
| --- | --- | --- | --- |
| **M1** | Discovery note (`docs/discovery.md`, <= 2 pages) | Done | [docs/discovery.md](docs/discovery.md) |
| **M2** | TMS client (25 rpm limiter, 4x backoff, pagination, idempotency) | Done | [lib/tms/client.ts](lib/tms/client.ts), [lib/tms/writeback.ts](lib/tms/writeback.ts) |
| **M3** | Multilingual agent (EN, Hinglish, HI, TA), reminder, refusal/abuse | Done | [lib/agent/state-machine.ts](lib/agent/state-machine.ts), [lib/agent/templates.ts](lib/agent/templates.ts) |
| **M4** | Idempotent TMS write-back + per-shipment timeline | Done | [lib/tms/writeback.ts](lib/tms/writeback.ts), `TimelineEvent` |
| **M5** | Ops Console (`/ops`): filters, chat, takeover, manual actions, metrics | Done | [app/ops/page.tsx](app/ops/page.tsx) |
| **M6** | Safety: PII masking, no false promises, `STOP` opt-out | Done | [lib/agent/pii.ts](lib/agent/pii.ts), [lib/agent/policy.ts](lib/agent/policy.ts) |
| **G1** | 300-conversation eval harness + ₹ cost/rescued shipment | Done | [scripts/eval.ts](scripts/eval.ts), [docs/eval-report.md](docs/eval-report.md) (**300/300**) |
| **G2** | Per-brand configuration (tone, allowed actions, languages) | Done | [lib/config/brands.ts](lib/config/brands.ts) |
| **Bonus 1** | Pincode serviceability check before address update | Done | `GET /v1/pincodes/{pincode}` in `state-machine.ts` |
| **Bonus 2** | Replies in Hindi Devanagari & Tamil script | Done | [lib/agent/language.ts](lib/agent/language.ts), [lib/agent/templates.ts](lib/agent/templates.ts) |
| **Bonus 3** | Outbound voice call for no-reply (Twilio + IVR simulator) | Done | [lib/voice/outbound.ts](lib/voice/outbound.ts), `/api/voice/*`, `/ops` |
| **Eval Hooks** | `POST /api/eval/conversations` & `/messages` | Verified Live | [app/api/eval/conversations/route.ts](app/api/eval/conversations/route.ts) |

---

## Architecture (Mermaid)

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox API"] -->|Poll 25 req/min + Webhook trigger| Sync["Poll & Sync Service"]
    Sync --> DB[("Supabase PostgreSQL (Prisma)")]
    Cust["Customer Chat UI (/chat/[id])"] --> Agent["Deterministic State Machine"]
    Eval["Eval Hooks (/api/eval/*)"] --> Agent
    Voice["Voice IVR (/api/voice/*)"] --> Agent
    Agent -->|Masked Text Only| Groq["Groq Structured Extractor"]
    Agent -->|Fallback| Regex["Multilingual Regex Extractor"]
    Agent --> WB["Idempotent Writeback Service"]
    Ops["Ops Console (/ops)"] -->|Manual Actions, Voice & Takeover| WB
    WB -->|sha256 Idempotency-Key + GET verify| TMS
    WB --> DB
    Cron["Reminder & Voice Crons"] --> DB
```

---

## Setup

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Variables (`.env.example`)
Copy [`.env.example`](.env.example) to `.env.local` and configure:

```bash
cp .env.example .env.local
```

| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | `postgresql://...` | Supabase / PostgreSQL URI (use port `6543?pgbouncer=true&sslmode=require` on Vercel serverless; `5432?sslmode=require` locally) |
| `GROQ_API_KEY` | Optional | — | Groq API key for structured JSON extraction; deterministic regex fallback runs if omitted |
| `GROQ_MODEL` | Optional | `llama-3.1-8b-instant` | Groq model ID |
| `TMS_BASE_URL` | Yes | `https://d2fx6o52qv8n2b.cloudfront.net` | Dellivery TMS Sandbox API base URL |
| `TMS_API_KEY` | For live TMS | — | Tenant Bearer key from `POST /v1/sandbox/tenants` |
| `ENABLE_EVAL_HOOKS` | Optional | `true` | Enables `/api/eval/*` routes (`404` when not `"true"`) |
| `APP_BASE_URL` | Optional | `http://localhost:3000` | Public base URL (used for Twilio voice callback URLs) |
| `CRON_SECRET` | Yes | `change-me` | Protects `/api/reminders/run` & `/api/voice/run`; also fallback key for AES-GCM encryption |
| `REMINDER_DELAY_MINUTES` | Optional | `120` | Delay before sending the single no-reply reminder |
| `GROQ_INPUT_COST_PER_1M_TOKENS` | Optional | `0.05` | Input token cost rate (USD / 1M tokens) |
| `GROQ_OUTPUT_COST_PER_1M_TOKENS` | Optional | `0.08` | Output token cost rate (USD / 1M tokens) |
| `TWILIO_ACCOUNT_SID` | Optional | — | Twilio SID for live PSTN outbound calls (uses built-in IVR simulator if unset) |
| `TWILIO_AUTH_TOKEN` | Optional | — | Twilio Auth Token |
| `TWILIO_FROM_NUMBER` | Optional | — | Twilio caller ID number |

### 3. Database & Pilot Pack Setup
1. Place pilot pack files under `data/pilot-pack/` (see [`data/README.md`](data/README.md); JSONL files are gitignored and never exposed in `public/`).
2. Generate Prisma client and push schema:
   ```bash
   npx prisma generate
   npx prisma db push
   ```
3. Optional — import 100 demo shipments & conversations:
   ```bash
   npm run data:import -- --limit=100 --with-conversations
   ```
4. Start the app:
   ```bash
   npm run build && npm run start   # fastest production mode
   # or: npm run dev
   ```

---

## Test Logins, Keys & Demo Access

- **Web UI (`/` and `/ops`):** Open access for pilot evaluation — no separate user login form is required.
- **TMS Sandbox Tenant Key (if testing live TMS):**
  ```bash
  curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
    -H "Content-Type: application/json" \
    -d '{"name":"dellivery-pilot-team"}'
  ```
- **Protected Cron Endpoints (`/api/reminders/run`, `/api/voice/run`):**
  Authenticate with header `Authorization: Bearer <CRON_SECRET>` (or `x-cron-secret: <CRON_SECRET>`).
- **Automated Eval Hooks (`ENABLE_EVAL_HOOKS=true`):**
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

---

## Available Commands

```bash
npm run data:analyze              # Analyze pilot-pack JSONLs -> docs/data-analysis.md
npm run data:import -- --limit=100 # Seed demo shipments into PostgreSQL
npm run eval                      # Run 300-conversation eval -> docs/eval-report.md
npm test                          # Run Vitest suite (24 tests across 4 files)
npm run typecheck                 # Run tsc --noEmit
npm run build                     # Generate Prisma client + Next.js production build
npm run start                     # Run production server
```

---

## AI Usage Log

### Runtime AI Usage (Product)
- **Model:** Groq `llama-3.1-8b-instant` (`temperature: 0`, `response_format: json_object`, validated with Zod).
- **Role:** Strictly scoped to structured NLU extraction (`language`, `intent`, `date_offset`, `weekday`, `slot`, `address`, `wants_prepaid`, `refusal`, `insists_not_ordered`, `abusive`, `confidence`). It **never** generates free-form customer replies or executes TMS writes directly.
- **PII Protection:** `maskPiiForLlm()` strips phone numbers, emails, OTPs, and card-like numbers before any prompt leaves the server.
- **Deterministic Bypass & Fallback:** `STOP`, abuse, discount/refund demands, and short confirmations skip Groq completely; any Groq failure, timeout (`3.5s`), or missing `GROQ_API_KEY` seamlessly falls back to [lib/agent/fallback-extract.ts](lib/agent/fallback-extract.ts).
- **Cost Economics:** Estimated `< ₹0.01` per rescued shipment (`$0.05/1M` input, `$0.08/1M` output) — well below the ₹10 ops ceiling.

### Engineering AI Assistance Log
- Used AI coding assistance during the 5-day FDE sprint for scaffolding Next.js App Router endpoints, Prisma schema, multilingual template localization (English, Hinglish, Hindi Devanagari, Tamil), Vitest test suites, and iterative failure analysis on the 300-conversation eval harness (improving baseline `93.3%` → `100.0%`).
- All outputs were verified via `tsc --noEmit`, 24 mocked unit/integration tests, 300-conversation offline evaluation, and live end-to-end tests against the hosted TMS sandbox and Supabase PostgreSQL.

---

## Eval Summary & Safety

- **Eval Results ([docs/eval-report.md](docs/eval-report.md)):** Baseline `93.3% (280/300)` → Refined **`100.0% (300/300)`** across `en`, `hinglish`, `hi`, and `ta` and all 9 gold outcome categories.
- **Safety & Idempotency:** Every TMS write uses `sha256(awb + ":" + action + ":" + canonicalJson(payload))`, saves `WritebackAttempt` before calling TMS, retries with the exact same key/payload, reconciles lost responses via `GET /v1/shipments/{awb}`, and deduplicates repeated confirmations.
