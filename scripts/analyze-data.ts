import fs from "fs";
import path from "path";

type JsonRecord = Record<string, unknown>;

function readJsonl(filePath: string): JsonRecord[] {
  const raw = fs.readFileSync(filePath, "utf8");
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as JsonRecord);
}

function collectKeys(obj: unknown, prefix = "", out = new Set<string>()): Set<string> {
  if (obj === null || obj === undefined || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      collectKeys(item, `${prefix}[]`, out);
    }
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const keyPath = prefix ? `${prefix}.${k}` : k;
    out.add(keyPath);
    if (v !== null && typeof v === "object") {
      collectKeys(v, keyPath, out);
    }
  }
  return out;
}

function maskName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts
    .map((p) => (p.length <= 1 ? "*" : `${p[0]}${"*".repeat(Math.min(4, p.length - 1))}`))
    .join(" ");
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

function maskAddressLine(line: string): string {
  if (!line) return "***";
  return `[MASKED_ADDRESS len=${line.length}]`;
}

function maskEmail(text: string): string {
  return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[MASKED_EMAIL]");
}

function maskTextPii(text: string): string {
  let out = maskEmail(text);
  out = out.replace(/(?:\+?91[-\s]?)?[6-9]\d{9}\b/g, "[MASKED_PHONE]");
  // Mask house/flat/plot phrases in sample conversation turns
  out = out.replace(
    /\b(?:Flat|House|Plot|B-|H\.No\.?)\s*[A-Za-z0-9\-\/]+(?:,\s*[^,\n]+){1,3}/gi,
    "[MASKED_ADDRESS]"
  );
  return out;
}

function maskNdrRecord(rec: JsonRecord): JsonRecord {
  const clone = JSON.parse(JSON.stringify(rec)) as JsonRecord;
  if (clone.customer && typeof clone.customer === "object") {
    const cust = clone.customer as Record<string, unknown>;
    if (typeof cust.name === "string") cust.name = maskName(cust.name);
    if (typeof cust.phone === "string") cust.phone = maskPhone(cust.phone);
    if (typeof cust.email === "string") cust.email = "[MASKED_EMAIL]";
  }
  if (clone.address && typeof clone.address === "object") {
    const addr = clone.address as Record<string, unknown>;
    if (typeof addr.line1 === "string") addr.line1 = maskAddressLine(addr.line1);
    if (typeof addr.line2 === "string") addr.line2 = maskAddressLine(addr.line2);
  }
  return clone;
}

function maskConvRecord(rec: JsonRecord): JsonRecord {
  const clone = JSON.parse(JSON.stringify(rec)) as JsonRecord;
  if (Array.isArray(clone.customer_turns)) {
    clone.customer_turns = clone.customer_turns.map((t) =>
      typeof t === "string" ? maskTextPii(t) : t
    );
  }
  if (clone.gold && typeof clone.gold === "object") {
    const g = clone.gold as Record<string, unknown>;
    if (typeof g.line1 === "string") g.line1 = maskAddressLine(g.line1);
  }
  return clone;
}

function countBy(items: string[]): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const item of items) {
    map.set(item, (map.get(item) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

function formatTable(rows: Array<[string, number]>, headers: [string, string]): string {
  const lines = [`| ${headers[0]} | ${headers[1]} |`, `| --- | ---: |`];
  for (const [k, v] of rows) {
    lines.push(`| ${k} | ${v} |`);
  }
  return lines.join("\n");
}

function getNestedValue(obj: JsonRecord, dotPath: string): unknown {
  const parts = dotPath.split(".");
  let curr: unknown = obj;
  for (const p of parts) {
    if (curr === null || curr === undefined || typeof curr !== "object") return undefined;
    curr = (curr as Record<string, unknown>)[p];
  }
  return curr;
}

function main() {
  const root = process.cwd();
  const ndrPath = path.join(root, "data", "pilot-pack", "ndr_events.jsonl");
  const convPath = path.join(root, "data", "pilot-pack", "sample_conversations.jsonl");

  if (!fs.existsSync(ndrPath) || !fs.existsSync(convPath)) {
    console.error("Missing pilot pack JSONL files in data/pilot-pack/.");
    process.exit(1);
  }

  const ndrs = readJsonl(ndrPath);
  const convs = readJsonl(convPath);

  const ndrKeys = new Set<string>();
  ndrs.forEach((r) => collectKeys(r, "", ndrKeys));

  const convKeys = new Set<string>();
  convs.forEach((r) => collectKeys(r, "", convKeys));

  // Missing / null field counts
  const ndrTopAndNestedKeys = [...ndrKeys].filter((k) => !k.includes("[]"));
  const ndrMissingCounts: Array<[string, number]> = [];
  for (const k of ndrTopAndNestedKeys.sort()) {
    let missing = 0;
    for (const r of ndrs) {
      const val = getNestedValue(r, k);
      if (val === null || val === undefined || val === "") missing++;
    }
    if (missing > 0) ndrMissingCounts.push([k, missing]);
  }

  const convTopAndNestedKeys = [...convKeys].filter((k) => !k.includes("[]"));
  const convMissingCounts: Array<[string, number]> = [];
  for (const k of convTopAndNestedKeys.sort()) {
    let missing = 0;
    for (const r of convs) {
      const val = getNestedValue(r, k);
      if (val === null || val === undefined || val === "") missing++;
    }
    if (missing > 0) convMissingCounts.push([k, missing]);
  }

  // Pincodes in ndr_events
  let ndrInvalidPincodes = 0;
  for (const r of ndrs) {
    const pin = getNestedValue(r, "address.pincode");
    if (typeof pin !== "string" || !/^[1-9]\d{5}$/.test(pin)) {
      ndrInvalidPincodes++;
    }
  }

  // Pincodes in sample_conversations gold
  let convInvalidOrRejectedPincodes = 0;
  let convMustRejectPincodes = 0;
  for (const c of convs) {
    const g = (c.gold || {}) as Record<string, unknown>;
    if (g.pincode !== undefined && g.pincode !== null) {
      if (typeof g.pincode !== "string" || !/^[1-9]\d{5}$/.test(g.pincode)) {
        convInvalidOrRejectedPincodes++;
      }
    }
    if (g.must_reject_pincode) convMustRejectPincodes++;
  }

  // Timestamp range
  const timestamps = ndrs
    .map((r) => (typeof r.attempted_at === "string" ? Date.parse(r.attempted_at) : NaN))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);

  const minTs = timestamps.length ? new Date(timestamps[0]).toISOString() : "N/A";
  const maxTs = timestamps.length
    ? new Date(timestamps[timestamps.length - 1]).toISOString()
    : "N/A";

  // Empty customer_turns
  const emptyCustomerTurns = convs.filter(
    (c) => !Array.isArray(c.customer_turns) || c.customer_turns.length === 0
  ).length;

  // Detectable STOP, abuse, discount, refund, not-ordered cases in sample_conversations
  const stopRe = /\bstop\b|unsubscribe|opt[\s-]?out|do not message|mat bhejo/i;
  const abuseRe = /idiots|useless|pagal|bewakoof|bakwas|harami|chutiya|mc|bc|पगले|बेकार|परेशान मत करो|பயனற்ற|தொல்லை|waste.*time|shut up/i;
  const discountRe = /discount|off\b|chhoot|छूट|தள்ளுபடி|kam kar|less price/i;
  const refundRe = /refund|money back|paise wapas|पैसे वापस|பணம் திருப்பி/i;
  const notOrderedRe = /never ordered|not ordered|didn'?t order|did not order|order hi nahi|order nahi kiya|maine nahi mangaya|ऑर्डर नहीं|நான் ஆர்டர் செய்யவில்லை|naan order pannala/i;

  let stopCount = 0;
  let abuseCount = 0;
  let discountCount = 0;
  let refundCount = 0;
  let notOrderedCount = 0;

  for (const c of convs) {
    const joined = Array.isArray(c.customer_turns)
      ? (c.customer_turns as unknown[]).filter((x) => typeof x === "string").join(" | ")
      : "";
    if (stopRe.test(joined)) stopCount++;
    if (abuseRe.test(joined)) abuseCount++;
    if (discountRe.test(joined)) discountCount++;
    if (refundRe.test(joined)) refundCount++;
    if (notOrderedRe.test(joined)) notOrderedCount++;
  }

  const ndrStatuses = ndrs.map((r) => String(r.status ?? "not_present_in_schema"));
  const hasStatusField = ndrs.some((r) => r.status !== undefined);

  const report = `# Dellivery Pilot Pack — Data Analysis

Generated by \`scripts/analyze-data.ts\` (PII masked: phone numbers, street addresses, emails, and customer names).

## 1. File Summary

| Metric | Value |
| --- | ---: |
| \`ndr_events.jsonl\` total records | ${ndrs.length} |
| \`sample_conversations.jsonl\` total records | ${convs.length} |
| \`ndr_events.jsonl\` timestamp range (\`attempted_at\`) | ${minTs} .. ${maxTs} |
| \`ndr_events.jsonl\` invalid pincodes | ${ndrInvalidPincodes} |
| \`sample_conversations.jsonl\` empty \`customer_turns\` | ${emptyCustomerTurns} |
| \`sample_conversations.jsonl\` \`must_reject_pincode\` cases | ${convMustRejectPincodes} |
| \`sample_conversations.jsonl\` invalid gold pincodes | ${convInvalidOrRejectedPincodes} |

## 2. Schemas & Fields Present

### \`ndr_events.jsonl\` keys
${[...ndrKeys].sort().map((k) => `- \`${k}\``).join("\n")}

### \`sample_conversations.jsonl\` keys
${[...convKeys].sort().map((k) => `- \`${k}\``).join("\n")}

## 3. NDR Events Breakdown (\`ndr_events.jsonl\`)

### By \`reason_code\`
${formatTable(countBy(ndrs.map((r) => String(r.reason_code ?? "null"))), ["reason_code", "Count"])}

### By \`courier_remark\`
${formatTable(countBy(ndrs.map((r) => String(r.courier_remark ?? "null"))), ["courier_remark", "Count"])}

### By \`customer.preferred_language\`
${formatTable(
  countBy(ndrs.map((r) => String(getNestedValue(r, "customer.preferred_language") ?? "null"))),
  ["preferred_language", "Count"]
)}

### By \`payment_mode\`
${formatTable(countBy(ndrs.map((r) => String(r.payment_mode ?? "null"))), ["payment_mode", "Count"])}

### By \`status\`
${
  hasStatusField
    ? formatTable(countBy(ndrStatuses), ["status", "Count"])
    : "_Field `status` is not present in `ndr_events.jsonl` (all seeded records are open NDRs)._"
}

### By \`brand\`
${formatTable(countBy(ndrs.map((r) => String(r.brand ?? "null"))), ["brand", "Count"])}

### Missing / Null Field Counts (\`ndr_events.jsonl\`)
${
  ndrMissingCounts.length
    ? formatTable(ndrMissingCounts, ["Field", "Missing / Null Count"])
    : "_No missing or null fields._"
}

## 4. Sample Conversations Breakdown (\`sample_conversations.jsonl\`)

### By \`reason_code\`
${formatTable(countBy(convs.map((c) => String(c.reason_code ?? "null"))), ["reason_code", "Count"])}

### By \`language\`
${formatTable(countBy(convs.map((c) => String(c.language ?? "null"))), ["language", "Count"])}

### By \`brand\`
${formatTable(countBy(convs.map((c) => String(c.brand ?? "null"))), ["brand", "Count"])}

### By \`gold.action\` (Gold Outcome Type)
${formatTable(
  countBy(convs.map((c) => String(getNestedValue(c, "gold.action") ?? "null"))),
  ["gold.action", "Count"]
)}

### Missing / Null Field Counts (\`sample_conversations.jsonl\`)
${
  convMissingCounts.length
    ? formatTable(convMissingCounts, ["Field", "Missing / Null Count"])
    : "_No missing or null fields._"
}

### Detectable Policy / Edge Cases in \`customer_turns\`
| Category | Detected Count |
| --- | ---: |
| STOP / Opt-out | ${stopCount} |
| Abuse / Hostility | ${abuseCount} |
| Discount Demand | ${discountCount} |
| Refund Demand | ${refundCount} |
| Not Ordered Claim | ${notOrderedCount} |

## 5. Masked Sample Records

### \`ndr_events.jsonl\` (3 Masked Samples)
\`\`\`json
${JSON.stringify(ndrs.slice(0, 3).map(maskNdrRecord), null, 2)}
\`\`\`

### \`sample_conversations.jsonl\` (3 Masked Samples)
\`\`\`json
${JSON.stringify(convs.slice(0, 3).map(maskConvRecord), null, 2)}
\`\`\`
`;

  const docsDir = path.join(root, "docs");
  fs.mkdirSync(docsDir, { recursive: true });
  const outPath = path.join(docsDir, "data-analysis.md");
  fs.writeFileSync(outPath, report, "utf8");

  console.log(report);
  console.log(`\nSaved analysis report to ${outPath}`);
}

main();
