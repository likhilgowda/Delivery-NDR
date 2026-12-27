# Dellivery NDR Rescue — Product Discovery & Pilot Plan

## 1. Stakeholders & Users
- **Ritu Malhotra (Head of Last-Mile Operations, Dellivery):** Owns pilot KPIs (RTO rate, re-attempt success, median resolution time, cost per rescued shipment).
- **Fatima (NDR Desk Lead) & 40-Person Gurugram NDR Desk:** Currently calls COD NDR customers from spreadsheets; needs full visibility, human takeover, and manual TMS write-back tools.
- **End Customers (D2C Shoppers):** Reply in English, Hinglish (Roman), Hindi (Devanagari), and Tamil; expect fast, polite WhatsApp-style resolution.
- **2,000 D2C Brands & Couriers:** Brands suffer INR 150–200 two-way freight loss per RTO and forbid unauthorized discounts/refunds. Couriers are penalized for double-booked re-attempts or unserviceable addresses.

## 2. Today's Process & Problem Cost
- Roughly **18%** of COD shipments fail on first delivery attempt (NDR).
- The 40-person Gurugram desk calls manually from spreadsheets and reaches only **~35%** of customers, often **after** the courier has already marked the shipment for RTO.
- Each RTO costs the brand **INR 150–200** in two-way freight, driving brand churn.

## 3. Pilot Goals (4-Week Target)
| Metric | Baseline | 4-Week Pilot Target |
| --- | --- | --- |
| Customer contact SLA | Late (often post-RTO) | **< 30 minutes** from NDR |
| Pilot brand RTO rate | **31%** | **< 24%** |
| Re-attempt delivery success | — | **> 70%** |
| Median time to resolve | — | **< 2 hours** |
| Cost per rescued shipment | Manual ops payroll | **< ₹10 / rescued shipment** |

## 4. Scope & Non-Scope
**In Scope (v1 Pilot):**
- Paginated polling of Dellivery TMS (`/v1/ndr`, 50/page, 25 req/min token bucket) + webhook trigger.
- Multilingual WhatsApp-style web chat (English, Hinglish, Hindi Devanagari, Tamil).
- Deterministic state machine + structured Groq extraction (with regex fallback) for re-attempt scheduling (today to +3 days IST, no Sundays), address/landmark/pincode correction (with `/v1/pincodes/{pincode}` serviceability check), COD-to-prepaid switch, RTO confirmation, STOP opt-out, abuse polite close, and single no-reply reminder.
- Idempotent TMS write-back (`Idempotency-Key` + DB `WritebackAttempt` + `GET /v1/shipments/{awb}` reconciliation).
- Ops Console (`/ops`) with live funnel metrics, filters, chat thread, timeline, write-back audit, human takeover, and manual actions.

**Out of Scope (Non-Scope for v1 Pilot):**
- Issuing refunds, discounts, or free delivery promises.
- Changing courier routing logic or replacing the Dellivery TMS.
- Production WhatsApp Business API integration (web chat simulates WhatsApp in pilot).
- Full live telephony billing/carrier provisioning beyond the v1 automated voice IVR fallback (which ships with Twilio Programmable Voice + built-in IVR simulator for no-reply escalation).

## 5. Success Metrics & Funnel Definitions
- **Contacted:** Conversations where the opening agent message was sent.
- **Replied:** Conversations with at least one customer message.
- **Resolved:** Conversations in `RESOLVED`, `RTO_CONFIRMED`, `OPTED_OUT`, or `CLOSED_ABUSE`.
- **Rescued:** Conversations ending in `REATTEMPT_SCHEDULED`, `ADDRESS_UPDATED`, or `PREPAID_SWITCHED`.
- **Rescued %:** `Rescued / Contacted × 100`.
- **Cost per Rescued Shipment:** Estimated Groq token cost divided by Rescued count. Using `llama-3.1-8b-instant` (`$0.05/1M` input, `$0.08/1M` output) with ~350 input + ~90 output tokens per turn and ~1.5 turns/conversation yields **< ₹0.01 per rescued shipment** (well under the **₹10** finance ceiling, even including hosting overhead).

## 6. Key Risks & Mitigations
| Risk | Mitigation |
| --- | --- |
| **TMS flakiness & 30 rpm limit** | Token-bucket self-limiting at 25 req/min/key; max 4 retries with exponential backoff + jitter; respect `Retry-After`. |
| **Double-booking / lost write responses** | Deterministic `sha256(awb:action:canonicalJson(payload))` `Idempotency-Key`; DB unique constraint; verify via `GET /v1/shipments/{awb}` before marking `AMBIGUOUS`. |
| **PII & Legal compliance** | Mask phones, emails, OTPs before Groq; never send customer phone/address/name to LLM; mask PII in logs and UI. |
| **STOP & Abuse handling** | Deterministic pre-Groq `STOP` check triggers `opt-out` and blocks all future messages/reminders; abuse closes politely (`CLOSED_ABUSE`) and escalates to human. |
| **Unserviceable / bad pincode** | Strict 6-digit validation + mandatory `GET /v1/pincodes/{pincode}` check before any address write. |
| **False promises (discounts/refunds)** | Policy guard + brand config explicitly forbid discounts/refunds/free delivery; offer only valid resolution paths. |
| **Language/script mismatch & spam** | Auto-detect Devanagari, Tamil, Hinglish, English; single reminder only (`REMINDER_DELAY_MINUTES`), then escalate to human ops. |

## 7. Key Trade-Offs & Week 1 Rollout Plan
- **Deterministic State Machine + Structured Extraction vs. Free-form Chatbot:** Guarantees zero hallucinated dates, zero illegal promises, and predictable TMS writes at < ₹0.01/shipment.
- **Polling as Source of Truth vs. Webhook-Only:** Prevents missed NDRs from dropped webhook deliveries; webhooks simply trigger an immediate poll.
- **Week 1 Rollout:** (Days 1–2) Shadow-run on 2 pilot brands, verify idempotency and pincode checks in staging; (Days 3–4) Enable live web-chat links on `CUSTOMER_NOT_REACHABLE` and `ADDRESS_ISSUE` with Fatima's desk monitoring `/ops`; (Day 5) Review funnel metrics (Contacted, Replied, Rescued %, Cost/Rescued) and expand to all 5 reason codes.
