"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";

interface ConfigStatus {
  hasDatabase: boolean;
  hasTmsKey: boolean;
  hasGroqKey: boolean;
  evalHooksEnabled: boolean;
}

interface ShipmentItem {
  id: string;
  awb: string;
  ndrId: string | null;
  reasonCode: string;
  language: string;
  brandName: string | null;
  customerNameMasked: string | null;
  city: string | null;
  pincode: string | null;
  codAmount: number | null;
  status: string;
  conversations: Array<{ id: string; status: string; outcome: string | null }>;
}

interface ConversationSummary {
  id: string;
  awb: string;
  status: string;
  language: string;
  outcome: string | null;
  updatedAt: string;
  shipment: {
    brandName: string | null;
    reasonCode: string;
    city: string | null;
  };
  lastMessage: { text: string; sender: string } | null;
}

export default function HomePage() {
  const router = useRouter();
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [shipments, setShipments] = useState<ShipmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [sandboxReason, setSandboxReason] = useState("CUSTOMER_NOT_REACHABLE");
  const [sandboxLang, setSandboxLang] = useState("hinglish");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, convRes] = await Promise.all([
        fetch("/api/config-status"),
        fetch("/api/conversations?includeShipments=1"),
      ]);
      const cfg = (await cfgRes.json()) as ConfigStatus;
      setConfig(cfg);

      if (cfg.hasDatabase && convRes.ok) {
        const data = await convRes.json();
        setConversations(data.conversations || []);
        setShipments(data.recentShipments || []);
      }
    } catch {
      // ignore transient load error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handlePollTms() {
    setBusyAction("poll");
    setBanner(null);
    try {
      const res = await fetch("/api/tms/poll", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error || "Poll failed" });
      } else {
        setBanner({
          type: "ok",
          text: `Polled ${data.fetched} open NDRs (${data.conversationsCreated} new conversations created).`,
        });
        await loadData();
      }
    } catch {
      setBanner({ type: "err", text: "Network error polling TMS" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateSandboxNdr() {
    setBusyAction("sandbox");
    setBanner(null);
    try {
      const res = await fetch("/api/tms/sandbox-ndr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason_code: sandboxReason,
          language: sandboxLang,
          customer_name: "Demo Customer",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: data.error || "Failed to create sandbox NDR" });
      } else {
        setBanner({
          type: "ok",
          text: `Created sandbox NDR for AWB ${data.awb}.`,
        });
        await loadData();
      }
    } catch {
      setBanner({ type: "err", text: "Network error creating sandbox NDR" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartOrOpenChat(awb: string, existingConvId?: string) {
    if (existingConvId) {
      router.push(`/chat/${existingConvId}`);
      return;
    }
    setBusyAction(`start:${awb}`);
    try {
      const res = await fetch("/api/conversations/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ awb }),
      });
      const data = await res.json();
      if (res.ok && data.conversationId) {
        router.push(`/chat/${data.conversationId}`);
      } else {
        setBanner({ type: "err", text: data.error || "Could not start chat" });
      }
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Image
              src="/logo.png"
              alt="Dellivery NDR Rescue Logo"
              width={48}
              height={48}
              className="h-12 w-12 rounded-lg object-contain"
              priority
            />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                Dellivery NDR Rescue
              </h1>
              <p className="text-xs text-slate-500">
                Multilingual AI NDR Resolution • Idempotent TMS Write-Back • Ops Console
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handlePollTms}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${busyAction === "poll" ? "animate-spin" : ""}`}
              />
              Poll TMS
            </button>

            <button
              onClick={handleCreateSandboxNdr}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4 text-teal-600" />
              Create Sandbox NDR
            </button>

            <Link
              href="/ops"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-800"
            >
              Open Ops Console
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {config && (!config.hasDatabase || !config.hasTmsKey) && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="space-y-1 text-sm">
                <p className="font-semibold">Setup required in .env.local</p>
                {!config.hasDatabase && (
                  <p>
                    • <code className="rounded bg-amber-100 px-1">DATABASE_URL</code> is
                    missing. Add a PostgreSQL URL (Neon/Supabase/local Postgres) and run{" "}
                    <code className="rounded bg-amber-100 px-1">npx prisma db push</code>.
                  </p>
                )}
                {!config.hasTmsKey && (
                  <p>
                    • <code className="rounded bg-amber-100 px-1">TMS_API_KEY</code> is
                    missing. Create a sandbox key via{" "}
                    <code className="rounded bg-amber-100 px-1">
                      POST /v1/sandbox/tenants
                    </code>{" "}
                    and add it to <code className="rounded bg-amber-100 px-1">.env.local</code>.
                  </p>
                )}
                {!config.hasGroqKey && (
                  <p>
                    • <code className="rounded bg-amber-100 px-1">GROQ_API_KEY</code> is
                    not set — running safely with deterministic regex extraction fallback.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {banner && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm ${
              banner.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {banner.text}
          </div>
        )}

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Deterministic Guardrails
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              State machine enforces IST today..+3 days (no Sundays), pincode serviceability
              checks, STOP opt-out, zero discount/refund promises, and SHA-256 idempotent
              write-backs.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <MessageSquare className="h-4 w-4 text-teal-600" />
              4-Language Support
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Supports English, Hinglish Roman, Hindi Devanagari (हिंदी), and Tamil (தமிழ்)
              with automatic script/language switching and regex fallback.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Terminal className="h-4 w-4 text-slate-700" />
              Sandbox NDR Generator
            </div>
            <div className="mt-2 flex gap-2">
              <select
                value={sandboxReason}
                onChange={(e) => setSandboxReason(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
              >
                <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
                <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
                <option value="COD_NOT_READY">COD_NOT_READY</option>
                <option value="FUTURE_DELIVERY_REQUESTED">FUTURE_DELIVERY_REQUESTED</option>
                <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED</option>
              </select>
              <select
                value={sandboxLang}
                onChange={(e) => setSandboxLang(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
              >
                <option value="en">en</option>
                <option value="hinglish">hinglish</option>
                <option value="hi">hi</option>
                <option value="ta">ta</option>
              </select>
            </div>
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Active & Recent Conversations ({conversations.length})
              </h2>
              <button
                onClick={loadData}
                className="text-xs font-medium text-emerald-700 hover:underline"
              >
                Refresh
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {loading ? (
                <p className="p-4 text-sm text-slate-500">Loading conversations...</p>
              ) : conversations.length === 0 ? (
                <p className="p-4 text-sm text-slate-500">
                  No conversations yet. Poll TMS, create a sandbox NDR, or start a chat from
                  a shipment on the right.
                </p>
              ) : (
                conversations.slice(0, 12).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {c.awb}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                          {c.shipment.brandName || "Brand"}
                        </span>
                        <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-800">
                          {c.language}
                        </span>
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                          {c.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-500">
                        {c.lastMessage?.text || c.shipment.reasonCode}
                      </p>
                    </div>
                    <Link
                      href={`/chat/${c.id}`}
                      className="shrink-0 rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      Open Chat
                    </Link>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Recent NDR Shipments ({shipments.length})
              </h2>
              <span className="text-xs text-slate-500">Demo / Polled</span>
            </div>
            <div className="divide-y divide-slate-100">
              {loading ? (
                <p className="p-4 text-sm text-slate-500">Loading shipments...</p>
              ) : shipments.length === 0 ? (
                <p className="p-4 text-sm text-slate-500">
                  No shipments in database yet. Run{" "}
                  <code className="rounded bg-slate-100 px-1">npm run data:import</code> or
                  click Poll TMS.
                </p>
              ) : (
                shipments.slice(0, 12).map((s) => {
                  const activeConv = s.conversations[0];
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {s.awb}
                          </span>
                          <span className="text-xs text-slate-600">
                            {s.brandName || "—"} • {s.city || "—"}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                            {s.reasonCode}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {s.customerNameMasked || "Customer"} • COD ₹{s.codAmount ?? 0} •{" "}
                          {s.status}
                        </p>
                      </div>
                      <button
                        onClick={() => handleStartOrOpenChat(s.awb, activeConv?.id)}
                        disabled={busyAction === `start:${s.awb}`}
                        className="shrink-0 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        {activeConv ? "Open Chat" : "Start Chat"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
