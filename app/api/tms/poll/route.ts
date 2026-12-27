import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/lib/db";
import { pollTmsAndSync } from "@/lib/services/conversation";

export async function POST() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "DATABASE_URL is missing. Configure PostgreSQL first." },
      { status: 503 }
    );
  }
  if (!process.env.TMS_API_KEY) {
    return NextResponse.json(
      { error: "TMS_API_KEY is missing. Set TMS_API_KEY in .env.local." },
      { status: 400 }
    );
  }

  try {
    const result = await pollTmsAndSync();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to poll TMS";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
