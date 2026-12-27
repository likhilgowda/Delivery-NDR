import { NextRequest, NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/lib/db";
import { pollTmsAndSync } from "@/lib/services/conversation";

export async function POST(req: NextRequest) {
  // Read payload only for acknowledgment; never trust webhook payload as final truth
  await req.json().catch(() => null);

  if (!isDatabaseConfigured() || !process.env.TMS_API_KEY) {
    return NextResponse.json({
      ok: true,
      polled: false,
      note: "Webhook received; skipped poll because DATABASE_URL or TMS_API_KEY is not set.",
    });
  }

  try {
    const counts = await pollTmsAndSync();
    return NextResponse.json({ ok: true, polled: true, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Poll triggered by webhook failed";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
