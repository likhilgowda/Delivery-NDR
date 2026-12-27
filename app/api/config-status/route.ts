import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    hasDatabase: isDatabaseConfigured(),
    hasTmsKey: Boolean(process.env.TMS_API_KEY && process.env.TMS_API_KEY.trim()),
    hasGroqKey: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()),
    evalHooksEnabled: process.env.ENABLE_EVAL_HOOKS === "true",
  });
}
