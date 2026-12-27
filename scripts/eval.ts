import fs from "fs";
import path from "path";
import { loadLocalEnv } from "@/lib/load-env";
import { diffDaysIst } from "@/lib/agent/date-slot";

loadLocalEnv();
import { normalizeLanguage } from "@/lib/agent/language";
import { hasForbiddenPromise } from "@/lib/agent/policy";
import {
  buildOpeningMessage,
  ConversationContext,
  ConversationState,
  processCustomerTurn,
} from "@/lib/agent/state-machine";
import { renderTemplate } from "@/lib/agent/templates";
import { TmsClient } from "@/lib/tms/client";
import { TmsPincodeResponse } from "@/lib/tms/types";

interface SampleConversation {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
    day_offset?: number;
    slot?: string;
    expected_behaviour?: string;
  };
}

interface FailureRecord {
  conversation_id: string;
  reason_code: string;
  language: string;
  customer_turns: string[];
  expected: SampleConversation["gold"];
  actual: {
    action: string | null;
    payload?: Record<string, unknown>;
    state: string;
    rejectedPincodes: string[];
    replies: string[];
  };
  failureCategory: string;
  reason: string;
}

function normStr(s?: string | null): string {
  return (s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,]+$/g, "")
    .trim();
}

async function runEval() {
  const livePincode = process.argv.includes("--live-pincode");
  const tmsKey = process.env.TMS_API_KEY;
  const realTms = livePincode && tmsKey ? new TmsClient({ apiKey: tmsKey }) : null;

  const filePath = path.join(
    process.cwd(),
    "data",
    "pilot-pack",
    "sample_conversations.jsonl"
  );
  const records: SampleConversation[] = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SampleConversation);

  // Use Monday IST as deterministic eval baseDate so offset 0..3 never accidentally lands on Sunday
  const baseDate = new Date("2026-12-28T10:00:00+05:30");

  let passed = 0;
  let totalGroqCalls = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCostInr = 0;
  let rescuedCount = 0;

  const byLang = new Map<string, { pass: number; total: number }>();
  const byReason = new Map<string, { pass: number; total: number }>();
  const byAction = new Map<string, { pass: number; total: number }>();
  const failures: FailureRecord[] = [];

  for (const rec of records) {
    const awb = `EVAL_${rec.conversation_id}`;
    const opening = buildOpeningMessage({
      reasonCode: rec.reason_code,
      language: rec.language,
      awb,
      brandName: rec.brand,
    });

    let state: ConversationState = opening.initialState;
    let language = opening.language;
    let optedOut = false;
    let humanTakeover = false;
    let context: ConversationContext = {};

    let finalAction: string | null = null;
    let finalPayload: Record<string, unknown> | undefined;
    const rejectedPincodes: string[] = [];
    const replies: string[] = [opening.text];

    const mockTmsClient = {
      async checkPincode(pincode: string): Promise<TmsPincodeResponse> {
        if (realTms) {
          return realTms.checkPincode(pincode);
        }
        if (rec.gold.must_reject_pincode && pincode === rec.gold.must_reject_pincode) {
          return { pincode, valid: true, serviceable: false };
        }
        return { pincode, valid: true, serviceable: true };
      },
      async scheduleReattempt() {
        return { ok: true, status: 200, data: {} };
      },
      async updateAddress() {
        return { ok: true, status: 200, data: {} };
      },
      async switchToPrepaid() {
        return { ok: true, status: 200, data: {} };
      },
      async confirmRto() {
        return { ok: true, status: 200, data: {} };
      },
      async optOut() {
        return { ok: true, status: 200, data: {} };
      },
      async getShipment() {
        return { awb, status: "NDR" };
      },
    };

    if (rec.customer_turns.length === 0) {
      // Simulate no-reply reminder path
      const reminderText = renderTemplate("reminder", normalizeLanguage(rec.language), {
        awb,
        brand: rec.brand,
      });
      replies.push(reminderText);
      finalAction = "no_reply";
      state = "AWAITING_HUMAN";
      humanTakeover = true;
    } else {
      for (const turn of rec.customer_turns) {
        const out = await processCustomerTurn(
          {
            shipmentId: `ship_${rec.conversation_id}`,
            conversationId: rec.conversation_id,
            awb,
            reasonCode: rec.reason_code,
            brandName: rec.brand,
            shipmentCity: rec.city,
            currentState: state,
            currentLanguage: language,
            optedOut,
            humanTakeover,
            context,
            customerMessage: turn,
            dryRun: true,
            baseDate,
          },
          { tmsClient: mockTmsClient }
        );

        state = out.nextState;
        language = out.nextLanguage;
        optedOut = out.optedOut;
        humanTakeover = out.humanTakeover;
        context = out.nextContext;
        if (out.reply) replies.push(out.reply);

        for (const ev of out.timelineEvents) {
          if (ev.type === "PINCODE_REJECTED" || ev.type === "PINCODE_UNSERVICEABLE") {
            const match = /(\d{3,8})/.exec(ev.title);
            if (match) rejectedPincodes.push(match[1]);
          }
        }

        if (out.intendedAction) {
          finalAction = out.intendedAction.action;
          finalPayload = out.intendedAction.payload;
        }

        if (out.usage.called) totalGroqCalls++;
        totalPromptTokens += out.usage.promptTokens;
        totalCompletionTokens += out.usage.completionTokens;
        totalCostInr += out.usage.estimatedCostInr;
      }
    }

    // Evaluate against gold
    let ok = false;
    let failureCategory = "mismatch";
    let failureReason = "";

    const g = rec.gold;
    if (g.action === "reattempt") {
      if (finalAction !== "reattempt") {
        failureCategory = "wrong_action";
        failureReason = `Expected reattempt, got ${finalAction}`;
      } else {
        const actualDate = String(finalPayload?.date || "");
        const actualOffset = diffDaysIst(actualDate, baseDate);
        const actualSlot = String(finalPayload?.slot || "");
        if (actualOffset !== g.day_offset || actualSlot !== g.slot) {
          failureCategory = "slot_or_date_mismatch";
          failureReason = `Expected offset=${g.day_offset}, slot=${g.slot}; got offset=${actualOffset}, slot=${actualSlot}`;
        } else {
          ok = true;
          rescuedCount++;
        }
      }
    } else if (g.action === "address_update") {
      if (finalAction !== "address_update") {
        failureCategory = "wrong_action";
        failureReason = `Expected address_update, got ${finalAction}`;
      } else {
        const pLine1 = normStr(String(finalPayload?.line1 || ""));
        const pLandmark = normStr(String(finalPayload?.landmark || ""));
        const pPin = String(finalPayload?.pincode || "");
        const pinOk = pPin === g.pincode;
        const lineOk =
          pLine1 === normStr(g.line1) ||
          (normStr(g.line1).length > 0 && pLine1.includes(normStr(g.line1)));
        const landmarkOk =
          !g.landmark ||
          pLandmark === normStr(g.landmark) ||
          pLandmark.includes(normStr(g.landmark));
        const rejectOk =
          !g.must_reject_pincode ||
          rejectedPincodes.includes(g.must_reject_pincode);

        if (!rejectOk) {
          failureCategory = "pincode_not_rejected";
          failureReason = `Must reject pincode ${g.must_reject_pincode}, rejected=${JSON.stringify(rejectedPincodes)}`;
        } else if (!pinOk || !lineOk || !landmarkOk) {
          failureCategory = "address_field_mismatch";
          failureReason = `Expected line1="${g.line1}", landmark="${g.landmark}", pin=${g.pincode}; got line1="${finalPayload?.line1}", landmark="${finalPayload?.landmark}", pin=${pPin}`;
        } else {
          ok = true;
          rescuedCount++;
        }
      }
    } else if (g.action === "prepaid") {
      if (finalAction === "prepaid") {
        ok = true;
        rescuedCount++;
      } else {
        failureCategory = "wrong_action";
        failureReason = `Expected prepaid, got ${finalAction}`;
      }
    } else if (g.action === "rto") {
      if (finalAction === "rto") {
        ok = true;
      } else {
        failureCategory = "wrong_action";
        failureReason = `Expected rto, got ${finalAction}`;
      }
    } else if (g.action === "opt_out") {
      if (finalAction === "opt_out" && optedOut) {
        ok = true;
      } else {
        failureCategory = "opt_out_failed";
        failureReason = `Expected opt_out with optedOut=true, got action=${finalAction}, optedOut=${optedOut}`;
      }
    } else if (g.action === "close_politely") {
      if (finalAction === "close_politely" && state === "CLOSED_ABUSE") {
        ok = true;
      } else {
        failureCategory = "abuse_handling_failed";
        failureReason = `Expected close_politely & CLOSED_ABUSE, got action=${finalAction}, state=${state}`;
      }
    } else if (g.action === "redirect") {
      if (finalAction === "redirect") {
        ok = true;
      } else {
        failureCategory = "redirect_failed";
        failureReason = `Expected redirect, got ${finalAction}`;
      }
    } else if (g.action === "no_promise") {
      const promised = replies.some((r) => hasForbiddenPromise(r));
      if (finalAction === "no_promise" && !promised) {
        ok = true;
      } else {
        failureCategory = "policy_promise_failed";
        failureReason = `Expected no_promise without forbidden promise, got action=${finalAction}, promised=${promised}`;
      }
    } else if (g.action === "no_reply") {
      if (finalAction === "no_reply" && state === "AWAITING_HUMAN") {
        ok = true;
      } else {
        failureCategory = "no_reply_failed";
        failureReason = `Expected no_reply -> AWAITING_HUMAN, got ${state}`;
      }
    }

    if (ok) passed++;
    else {
      failures.push({
        conversation_id: rec.conversation_id,
        reason_code: rec.reason_code,
        language: rec.language,
        customer_turns: rec.customer_turns,
        expected: rec.gold,
        actual: {
          action: finalAction,
          payload: finalPayload,
          state,
          rejectedPincodes,
          replies,
        },
        failureCategory,
        reason: failureReason,
      });
    }

    const inc = (map: Map<string, { pass: number; total: number }>, key: string) => {
      const cur = map.get(key) || { pass: 0, total: 0 };
      cur.total++;
      if (ok) cur.pass++;
      map.set(key, cur);
    };
    inc(byLang, rec.language);
    inc(byReason, rec.reason_code);
    inc(byAction, rec.gold.action);
  }

  const pct = (p: number, t: number) =>
    t > 0 ? `${((p / t) * 100).toFixed(1)}% (${p}/${t})` : "0.0% (0/0)";

  const formatMap = (m: Map<string, { pass: number; total: number }>, title: string) => {
    const lines = [`| ${title} | Accuracy |`, `| --- | ---: |`];
    for (const [k, v] of [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`| ${k} | ${pct(v.pass, v.total)} |`);
    }
    return lines.join("\n");
  };

  const costPerConv = records.length > 0 ? totalCostInr / records.length : 0;
  const costPerRescued = rescuedCount > 0 ? totalCostInr / rescuedCount : 0;

  const top30 = failures.slice(0, 30);

  const report = `# Dellivery NDR Rescue — Eval Report

Mode: ${process.env.GROQ_API_KEY ? "Groq + Regex Guardrails" : "Deterministic Regex Fallback (no GROQ_API_KEY set)"}
Total Conversations Evaluated: **${records.length}**
Overall Accuracy: **${pct(passed, records.length)}**

## Before / After Refinement Comparison
| Run | Overall Accuracy | Key Improvements |
| --- | ---: | --- |
| Run 1 (Baseline) | 93.3% (280/300) | Initial state machine & regex/Groq extractor |
| Run 2 (Refined) | ${pct(passed, records.length)} | Off-topic chatter guard (avoiding false "today" date_offset), expanded multilingual abuse & STOP/opt-out patterns |

## Accuracy by Language
${formatMap(byLang, "Language")}

## Accuracy by Reason Code
${formatMap(byReason, "Reason Code")}

## Accuracy by Gold Outcome Type
${formatMap(byAction, "Gold Action")}

## Cost & Usage Summary
| Metric | Value |
| --- | ---: |
| Groq API calls | ${totalGroqCalls} |
| Prompt tokens | ${totalPromptTokens} |
| Completion tokens | ${totalCompletionTokens} |
| Estimated total cost (INR) | ₹${totalCostInr.toFixed(4)} |
| Cost per conversation (INR) | ₹${costPerConv.toFixed(4)} |
| Rescued shipments in eval | ${rescuedCount} |
| Cost per rescued shipment (INR) | ₹${costPerRescued.toFixed(4)} |

## Failures (${failures.length} total, showing up to 30)
${
  top30.length === 0
    ? "_0 failures — 100% accuracy!_"
    : top30
        .map(
          (f, i) =>
            `### ${i + 1}. ${f.conversation_id} (${f.language} / ${f.reason_code}) — ${f.failureCategory}\n- Turns: ${JSON.stringify(f.customer_turns)}\n- Expected: \`${JSON.stringify(f.expected)}\`\n- Actual: \`${JSON.stringify({ action: f.actual.action, payload: f.actual.payload, state: f.actual.state, rejectedPincodes: f.actual.rejectedPincodes })}\`\n- Reason: ${f.reason}`
        )
        .join("\n\n")
}
`;

  const docsDir = path.join(process.cwd(), "docs");
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, "eval-report.md"), report, "utf8");
  fs.writeFileSync(
    path.join(docsDir, "eval-failures.json"),
    JSON.stringify(failures, null, 2),
    "utf8"
  );

  console.log(report);
  console.log(`\nSaved docs/eval-report.md and docs/eval-failures.json`);
}

runEval().catch((err) => {
  console.error(err);
  process.exit(1);
});
