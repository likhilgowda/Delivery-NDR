# Architecture — Dellivery NDR Rescue

![Dellivery NDR Rescue Flow Diagram](docs/architecture-flow.jpg)

## 1. System Overview

Dellivery NDR Rescue is a Next.js 14 App Router monolith backed by Supabase PostgreSQL (via Prisma ORM), Groq structured extraction (`llama-3.1-8b-instant`) with deterministic regex fallback, and Twilio/simulated outbound voice escalation.

```mermaid
flowchart LR
    TMS["Dellivery TMS API"] -->|Paginated Poll 25 req/min + Webhook trigger| Ingest["Ingest & Sync Service"]
    Ingest --> DB[("Supabase PostgreSQL (Prisma)")]
    Chat["Customer Chat (/chat/[id])"] --> SM["Deterministic State Machine"]
    Eval["Eval Hooks (/api/eval/*)"] --> SM
    VoiceHook["Voice IVR (/api/voice/webhook & /voice-call)"] --> SM
    SM --> Guard["Policy, PII Masking & Date/Pincode Validators"]
    Guard -->|Masked text only| Groq["Groq Structured Extractor"]
    Guard -->|Offline / 429 fallback| Regex["Multilingual Regex Extractor"]
    SM --> WB["Idempotent Writeback Service"]
    Ops["Ops Console (/ops)"] -->|Takeover & Manual Actions| WB
    WB -->|sha256 Idempotency-Key + GET /shipments/{awb} verify| TMS
    WB --> DB
    Cron["Reminder & Voice Crons (/api/reminders/run, /api/voice/run)"] --> DB
```

## 2. Write-Back Idempotency Sequence

```mermaid
sequenceDiagram
    participant C as Customer / Ops / Voice
    participant SM as State Machine
    participant WB as Writeback Service
    participant DB as Supabase Postgres
    participant TMS as Dellivery TMS

    C->>SM: Reply (e.g. "kal subah bhej do")
    SM->>WB: executeIdempotentWriteback(awb, action, payload)
    WB->>DB: Check/Create WritebackAttempt (idempotencyKey = sha256)
    alt Already CONFIRMED
        DB-->>WB: Return cached CONFIRMED (no TMS call)
    else PENDING / Retry
        WB->>TMS: POST /v1/shipments/{awb}/reattempt (Idempotency-Key)
        alt Network / 5xx / Lost response after 4 retries
            WB->>TMS: GET /v1/shipments/{awb} (reconcile state/timeline)
        end
        WB->>DB: Update WritebackAttempt (CONFIRMED/AMBIGUOUS/FAILED) + TimelineEvent
    end
```

## 3. Data Model (`prisma/schema.prisma`)

| Model | Purpose | Key Fields & Constraints |
| --- | --- | --- |
| **`Shipment`** | Canonical NDR shipment state | `id`, `awb` (`@unique`), `ndrId`, `reasonCode`, `language`, `brandName`, `customerNameMasked`, `city`, `pincode`, `codAmount`, `status`, `rawJson` (sanitized) |
| **`Conversation`** | Active & historical chat lifecycle | `id`, `shipmentId` (FK), `awb`, `status`, `state`, `language`, `outcome`, `humanTakeover`, `reminderSentAt`, `voiceCallSentAt`, `voiceCallStatus`, `optedOut`, `resolvedAt`, `encryptedTmsKey` (AES-256-GCM), `isActive` (`@@unique([awb, isActive])`) |
| **`Message`** | Chat & system transcript | `id`, `conversationId` (FK), `sender` (`agent \| customer \| human \| system`), `text`, `language`, `createdAt` |
| **`TimelineEvent`** | Full per-shipment audit trail | `id`, `shipmentId` (FK), `conversationId` (FK), `type`, `title`, `metadataJson`, `createdAt` |
| **`WritebackAttempt`** | Idempotent TMS mutation ledger | `id`, `conversationId` (FK), `awb`, `action`, `payloadJson`, `idempotencyKey` (`@unique`), `status` (`PENDING \| SENT \| CONFIRMED \| AMBIGUOUS \| FAILED`), `responseJson`, `attempts` |
| **`VoiceCall`** | Outbound IVR call tracking | `id`, `conversationId` (FK), `awb`, `provider` (`twilio \| simulator`), `language`, `status`, `scriptText`, `dtmfOrSpeechInput`, `outcome`, `externalCallSid` |

**Security:** Row Level Security (RLS) is enabled on all 6 tables in Supabase with zero public `anon` policies, preventing PostgREST exposure while Prisma's server-side PostgreSQL connection retains full access.

## 4. Key Architectural Trade-Offs

| Decision | Chosen Approach | Alternative Rejected | Rationale |
| --- | --- | --- | --- |
| **Agent Control** | Deterministic state machine + Groq JSON extraction (regex fallback) | Free-form LLM chatbot | Eliminates hallucinated dates, Sunday bookings, unserviceable addresses, and illegal discount/refund promises while keeping cost `< ₹0.01`/rescued shipment. |
| **TMS Ingestion** | Paginated polling (`25 req/min` token bucket) + webhook trigger + bulk DB `createMany` | Webhook-only ingestion | Kick-off transcript noted webhooks occasionally drop events; polling guarantees completeness while batching reduces 2,000-row syncs from minutes to seconds. |
| **Write-Back Safety** | Deterministic `sha256(awb:action:canonicalJson(payload))` + `WritebackAttempt` + `GET /v1/shipments/{awb}` check | Fire-and-forget `POST` retries | Prevents double-booking courier runs when the TMS succeeds but drops the HTTP response. |
| **Voice Fallback** | Twilio Programmable Voice + built-in `/ops` IVR simulator | Carrier-only telephony dependency | Works immediately in pilot/eval demos without paid Twilio credits, and switches to real PSTN calls automatically when `TWILIO_*` env vars are set. |
| **Customer Channel** | WhatsApp-style Next.js web UI (`/chat/[conversationId]`) | Live Meta WABA approval | Meets the 5-day pilot timeline with full Hindi/Tamil rendering and zero Meta template approval delays. |
