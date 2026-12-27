import { NextRequest, NextResponse } from "next/server";
import { db, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

interface MetricsRow {
  total_conversations: number;
  contacted: number;
  replied: number;
  resolved: number;
  rescued: number;
  rto_confirmed: number;
  opted_out: number;
  human_needed: number;
  median_resolve_minutes: number | null;
  customer_turn_count: number;
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        error: "DATABASE_URL is missing. Configure PostgreSQL to view conversations.",
        conversations: [],
        metrics: null,
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(req.url);
  const statusFilter = searchParams.get("status") || "";
  const reasonFilter = searchParams.get("reason") || "";
  const languageFilter = searchParams.get("language") || "";
  const search = searchParams.get("q")?.trim() || "";
  const includeShipments = searchParams.get("includeShipments") === "1";

  const where: Record<string, unknown> = {};
  if (statusFilter && statusFilter !== "ALL") {
    where.status = statusFilter;
  }
  if (languageFilter && languageFilter !== "ALL") {
    where.language = languageFilter;
  }
  if (search) {
    where.awb = { contains: search, mode: "insensitive" };
  }
  if (reasonFilter && reasonFilter !== "ALL") {
    where.shipment = { reasonCode: reasonFilter };
  }

  const [metricsRows, filteredConversations, recentShipments] = await Promise.all([
    db.$queryRaw<MetricsRow[]>`
      SELECT
        COUNT(*)::int AS total_conversations,
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND m.sender = 'agent'
        ))::int AS contacted,
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND m.sender = 'customer'
        ))::int AS replied,
        COUNT(*) FILTER (WHERE c.state IN ('RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_ABUSE'))::int AS resolved,
        COUNT(*) FILTER (WHERE c.outcome IN ('REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'PREPAID_SWITCHED'))::int AS rescued,
        COUNT(*) FILTER (WHERE c.state = 'RTO_CONFIRMED')::int AS rto_confirmed,
        COUNT(*) FILTER (WHERE c."optedOut" = true OR c.state = 'OPTED_OUT')::int AS opted_out,
        COUNT(*) FILTER (WHERE c."humanTakeover" = true OR c.state = 'AWAITING_HUMAN')::int AS human_needed,
        (
          SELECT ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (
            ORDER BY EXTRACT(EPOCH FROM (c2."resolvedAt" - c2."createdAt")) / 60.0
          ))::numeric, 1)::float8
          FROM "Conversation" c2
          WHERE c2."resolvedAt" IS NOT NULL AND c2."resolvedAt" >= c2."createdAt"
        ) AS median_resolve_minutes,
        (
          SELECT COUNT(*)::int FROM "Message" m2 WHERE m2.sender = 'customer'
        ) AS customer_turn_count
      FROM "Conversation" c
    `,
    db.conversation.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        awb: true,
        status: true,
        state: true,
        language: true,
        outcome: true,
        humanTakeover: true,
        optedOut: true,
        reminderSentAt: true,
        resolvedAt: true,
        createdAt: true,
        updatedAt: true,
        shipment: {
          select: {
            id: true,
            awb: true,
            ndrId: true,
            reasonCode: true,
            brandName: true,
            customerNameMasked: true,
            city: true,
            pincode: true,
            codAmount: true,
            status: true,
          },
        },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, sender: true, text: true, createdAt: true },
        },
      },
    }),
    includeShipments
      ? db.shipment.findMany({
          orderBy: { updatedAt: "desc" },
          take: 25,
          select: {
            id: true,
            awb: true,
            ndrId: true,
            reasonCode: true,
            language: true,
            brandName: true,
            customerNameMasked: true,
            city: true,
            pincode: true,
            codAmount: true,
            status: true,
            conversations: {
              where: { isActive: true },
              select: { id: true, status: true, outcome: true },
              take: 1,
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const m = metricsRows[0] || {
    total_conversations: 0,
    contacted: 0,
    replied: 0,
    resolved: 0,
    rescued: 0,
    rto_confirmed: 0,
    opted_out: 0,
    human_needed: 0,
    median_resolve_minutes: null,
    customer_turn_count: 0,
  };

  const rescuedPct =
    m.contacted > 0 ? Math.round((m.rescued / m.contacted) * 1000) / 10 : 0;

  const inputCostPer1M = Number(process.env.GROQ_INPUT_COST_PER_1M_TOKENS ?? 0.05);
  const outputCostPer1M = Number(process.env.GROQ_OUTPUT_COST_PER_1M_TOKENS ?? 0.08);
  const estimatedUsd =
    ((m.customer_turn_count * 350) / 1_000_000) * inputCostPer1M +
    ((m.customer_turn_count * 90) / 1_000_000) * outputCostPer1M;
  const estimatedInr = estimatedUsd * 85;
  const costPerRescuedInr =
    m.rescued > 0 ? Math.round((estimatedInr / m.rescued) * 100) / 100 : null;

  const sanitizedConversations = filteredConversations.map((c) => ({
    id: c.id,
    awb: c.awb,
    status: c.status,
    state: c.state,
    language: c.language,
    outcome: c.outcome,
    humanTakeover: c.humanTakeover,
    optedOut: c.optedOut,
    reminderSentAt: c.reminderSentAt,
    resolvedAt: c.resolvedAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    shipment: c.shipment,
    lastMessage: c.messages[0] || null,
  }));

  return NextResponse.json({
    conversations: sanitizedConversations,
    recentShipments,
    metrics: {
      totalConversations: m.total_conversations,
      contacted: m.contacted,
      replied: m.replied,
      resolved: m.resolved,
      rescued: m.rescued,
      rescuedPct,
      rtoConfirmed: m.rto_confirmed,
      optedOut: m.opted_out,
      humanNeeded: m.human_needed,
      medianResolveMinutes: m.median_resolve_minutes,
      estimatedTotalCostInr: Math.round(estimatedInr * 100) / 100,
      costPerRescuedInr,
    },
  });
}
