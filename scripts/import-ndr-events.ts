import fs from "fs";
import path from "path";
import { loadLocalEnv } from "@/lib/load-env";
import { db, isDatabaseConfigured } from "@/lib/db";
import { bulkSyncNdrs } from "@/lib/services/conversation";
import { TmsNdrEvent } from "@/lib/tms/types";

loadLocalEnv();

function parseArgs() {
  const args = process.argv.slice(2);
  let limit: number | null = null;
  let withConversations = false;

  for (const arg of args) {
    if (arg.startsWith("--limit=")) {
      const n = Number(arg.split("=")[1]);
      if (!Number.isNaN(n) && n > 0) limit = n;
    } else if (arg === "--with-conversations") {
      withConversations = true;
    }
  }
  return { limit, withConversations };
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error(
      "ERROR: DATABASE_URL is not configured in environment / .env.local. Set DATABASE_URL to import shipments."
    );
    process.exit(1);
  }

  const { limit, withConversations } = parseArgs();
  const filePath = path.join(
    process.cwd(),
    "data",
    "pilot-pack",
    "ndr_events.jsonl"
  );
  if (!fs.existsSync(filePath)) {
    console.error(`Missing ${filePath}`);
    process.exit(1);
  }

  const lines = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seenAwbs = new Set<string>();
  const seenNdrIds = new Set<string>();
  const batch: TmsNdrEvent[] = [];

  for (const line of lines) {
    if (limit !== null && batch.length >= limit) break;
    const ndr = JSON.parse(line) as TmsNdrEvent;
    if (!ndr.awb || seenAwbs.has(ndr.awb)) continue;
    if (ndr.ndr_id && seenNdrIds.has(ndr.ndr_id)) continue;
    seenAwbs.add(ndr.awb);
    if (ndr.ndr_id) seenNdrIds.add(ndr.ndr_id);
    batch.push(ndr);
  }

  const synced = await bulkSyncNdrs(batch, {
    createConversations: withConversations,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        limit: limit ?? "all",
        withConversations,
        shipmentsUpserted: synced.shipmentsCreated + synced.shipmentsExisting,
        shipmentsCreated: synced.shipmentsCreated,
        conversationsCreated: synced.conversationsCreated,
      },
      null,
      2
    )
  );

  await db.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
