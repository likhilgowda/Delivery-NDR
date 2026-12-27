"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  PhoneCall,
  RefreshCw,
  Search,
  Send,
  UserCheck,
} from "lucide-react";

interface OpsMetrics {
  totalConversations: number;
  contacted: number;
  replied: number;
  resolved: number;
  rescued: number;
  rescuedPct: number;
  rtoConfirmed: number;
  optedOut: number;
  humanNeeded: number;
  medianResolveMinutes: number | null;
  estimatedTotalCostInr: number;
  costPerRescuedInr: number | null;
}

interface ConversationListItem {
  id: string;
  awb: string;
  status: string;
  state: string;
  language: string;
  outcome: string | null;
  humanTakeover: boolean;
  optedOut: boolean;
  updatedAt: string;
  shipment: {
    brandName: string | null;
    reasonCode: string;
    city: string | null;
    pincode: string | null;
    codAmount: number | null;
  };
  lastMessage: {
    text: string;
    sender: string;
    createdAt: string;
  } | null;
}

interface ConversationDetail {
  id: string;
  awb: string;
  status: string;
  state: string;
  language: string;
  outcome: string | null;
  humanTakeover: boolean;
  optedOut: boolean;
  reminderSentAt: string | null;
  voiceCallSentAt?: string | null;
  voiceCallStatus?: string | null;
  resolvedAt: string | null;
  shipment: {
    awb: string;
    ndrId: string | null;
    reasonCode: string;
    brandName: string | null;
    customerNameMasked: string | null;
    city: string | null;
    pincode: string | null;
    codAmount: number | null;
    status: string;
  };
  messages: Array<{
    id: string;
    sender: string;
    text: string;
    language: string | null;
    createdAt: string;
  }>;
  timelineEvents: Array<{
    id: string;
    type: string;
    title: string;
    createdAt: string;
  }>;
  writebackAttempts: Array<{
    id: string;
    action: string;
    status: string;
    idempotencyKeyShort: string;
    payloadJson: unknown;
    attempts: number;
    error: string | null;
    createdAt: string;
  }>;
  voiceCalls?: Array<{
    id: string;
    provider: string;
    language: string;
    status: string;
    scriptText: string;
    dtmfOrSpeechInput: string | null;
    outcome: string | null;
    durationSec: number | null;
    createdAt: string;
  }>;
}

const STATUS_BADGE: Record<string, string> = {
  RESOLVED: "bg-emerald-100 text-emerald-800",
  RTO_CONFIRMED: "bg-amber-100 text-amber-800",
  OPTED_OUT: "bg-rose-100 text-rose-800",
  CLOSED_ABUSE: "bg-rose-100 text-rose-800",
  AWAITING_HUMAN: "bg-orange-100 text-orange-800",
  OPEN: "bg-slate-100 text-slate-800",
};

export default function OpsConsolePage() {
  const [metrics, setMetrics] = useState<OpsMetrics | null>(null);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [reasonFilter, setReasonFilter] = useState("ALL");
  const [languageFilter, setLanguageFilter] = useState("ALL");
  const [searchAwb, setSearchAwb] = useState("");
  const [debouncedSearchAwb, setDebouncedSearchAwb] = useState("");
  const [humanMessage, setHumanMessage] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [loading, setLoading] = useState(true);

  // Manual action form state
  const [reattemptDate, setReattemptDate] = useState("");
  const [reattemptSlot, setReattemptSlot] = useState<"morning" | "afternoon" | "evening">(
    "morning"
  );
  const [addrLine1, setAddrLine1] = useState("");
  const [addrLandmark, setAddrLandmark] = useState("");
  const [addrCity, setAddrCity] = useState("");
  const [addrPincode, setAddrPincode] = useState("");
  const [rtoReason, setRtoReason] = useState("customer_refused");
  const [voiceDtmf, setVoiceDtmf] = useState("1");
  const [voiceSpeech, setVoiceSpeech] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchAwb(searchAwb.trim()), 250);
    return () => clearTimeout(t);
  }, [searchAwb]);

  const loadList = useCallback(async () => {
    const qs = new URLSearchParams();
    if (statusFilter !== "ALL") qs.set("status", statusFilter);
    if (reasonFilter !== "ALL") qs.set("reason", reasonFilter);
    if (languageFilter !== "ALL") qs.set("language", languageFilter);
    if (debouncedSearchAwb) qs.set("q", debouncedSearchAwb);

    try {
      const res = await fetch(`/api/conversations?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setMetrics(data.metrics);
        setConversations(data.conversations || []);
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, reasonFilter, languageFilter, debouncedSearchAwb]);

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/conversations/${id}`);
    if (res.ok) {
      const data = await res.json();
      setDetail(data.conversation);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadList();
        if (selectedId) loadDetail(selectedId);
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [loadList, loadDetail, selectedId]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  async function toggleTakeover() {
    if (!detail) return;
    const res = await fetch(`/api/conversations/${detail.id}/takeover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ humanTakeover: !detail.humanTakeover }),
    });
    if (res.ok) {
      setFeedback({
        type: "ok",
        text: !detail.humanTakeover
          ? "Human takeover enabled."
          : "Returned conversation to AI agent.",
      });
      await Promise.all([loadDetail(detail.id), loadList()]);
    }
  }

  async function sendHumanReply(e: FormEvent) {
    e.preventDefault();
    if (!detail || !humanMessage.trim()) return;
    const res = await fetch(`/api/conversations/${detail.id}/human-message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: humanMessage.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Failed to send message" });
      return;
    }
    setHumanMessage("");
    await Promise.all([loadDetail(detail.id), loadList()]);
  }

  async function runManualAction(payload: Record<string, unknown>) {
    if (!detail) return;
    setFeedback(null);
    const res = await fetch(`/api/conversations/${detail.id}/manual-action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Manual write-back failed" });
    } else {
      setFeedback({
        type: "ok",
        text: `Write-back ${data.result?.status || "CONFIRMED"} (key ${data.result?.idempotencyKey?.slice(0, 12) || ""}).`,
      });
      await Promise.all([loadDetail(detail.id), loadList()]);
    }
  }

  async function triggerVoiceCall(withSimulation: boolean) {
    if (!detail) return;
    setFeedback(null);
    const body = withSimulation
      ? voiceSpeech.trim()
        ? { speechText: voiceSpeech.trim() }
        : { dtmfDigit: voiceDtmf }
      : {};
    const res = await fetch(`/api/conversations/${detail.id}/voice-call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Voice call failed" });
      return;
    }
    setVoiceSpeech("");
    setFeedback({
      type: "ok",
      text: data.outcome
        ? `Voice call (${data.provider}) resolved: ${data.outcome}`
        : `Outbound voice call initiated via ${data.provider}.`,
    });
    await Promise.all([loadDetail(detail.id), loadList()]);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <Image
              src="/logo.png"
              alt="Dellivery NDR"
              width={36}
              height={36}
              className="h-9 w-9 rounded-md object-contain"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Dellivery NDR Ops Console
              </h1>
              <p className="text-xs text-slate-500">
                Live funnel metrics • Idempotent write-back audit • Auto-refreshes every 10s
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              loadList();
              if (selectedId) loadDetail(selectedId);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Now
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        {/* Metrics Cards */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-9">
          <MetricCard label="Contacted" value={metrics?.contacted ?? 0} />
          <MetricCard label="Replied" value={metrics?.replied ?? 0} />
          <MetricCard label="Resolved" value={metrics?.resolved ?? 0} />
          <MetricCard
            label="Rescued %"
            value={`${metrics?.rescuedPct ?? 0}%`}
            accent="emerald"
          />
          <MetricCard label="RTO Confirmed" value={metrics?.rtoConfirmed ?? 0} />
          <MetricCard label="Opted Out" value={metrics?.optedOut ?? 0} />
          <MetricCard
            label="Human Needed"
            value={metrics?.humanNeeded ?? 0}
            accent="amber"
          />
          <MetricCard
            label="Median Resolve"
            value={
              metrics?.medianResolveMinutes !== null &&
              metrics?.medianResolveMinutes !== undefined
                ? `${metrics.medianResolveMinutes}m`
                : "N/A"
            }
          />
          <MetricCard
            label="Cost / Rescued"
            value={
              metrics?.costPerRescuedInr !== null &&
              metrics?.costPerRescuedInr !== undefined
                ? `₹${metrics.costPerRescuedInr}`
                : "₹0 / N/A"
            }
            accent="teal"
          />
        </section>

        {/* Filters */}
        <section className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchAwb}
              onChange={(e) => setSearchAwb(e.target.value)}
              placeholder="Search AWB..."
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">OPEN</option>
            <option value="AWAITING_SLOT">AWAITING_SLOT</option>
            <option value="AWAITING_DATE">AWAITING_DATE</option>
            <option value="AWAITING_ADDRESS">AWAITING_ADDRESS</option>
            <option value="AWAITING_HUMAN">AWAITING_HUMAN</option>
            <option value="RESOLVED">RESOLVED</option>
            <option value="RTO_CONFIRMED">RTO_CONFIRMED</option>
            <option value="OPTED_OUT">OPTED_OUT</option>
            <option value="CLOSED_ABUSE">CLOSED_ABUSE</option>
          </select>

          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All Reasons</option>
            <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
            <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
            <option value="FUTURE_DELIVERY_REQUESTED">FUTURE_DELIVERY_REQUESTED</option>
            <option value="COD_NOT_READY">COD_NOT_READY</option>
            <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED</option>
          </select>

          <select
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All Languages</option>
            <option value="en">English (en)</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi (hi)</option>
            <option value="ta">Tamil (ta)</option>
          </select>
        </section>

        {/* Split Table + Detail Panel */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-7">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">AWB / Brand</th>
                    <th className="px-3 py-2.5">Reason</th>
                    <th className="px-3 py-2.5">Lang</th>
                    <th className="px-3 py-2.5">Status / Outcome</th>
                    <th className="px-3 py-2.5">Last Message</th>
                    <th className="px-3 py-2.5">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        Loading conversations...
                      </td>
                    </tr>
                  ) : conversations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        No conversations match the current filters.
                      </td>
                    </tr>
                  ) : (
                    conversations.map((c) => {
                      const active = selectedId === c.id;
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedId(c.id)}
                          className={`cursor-pointer transition-colors ${
                            active ? "bg-emerald-50/70" : "hover:bg-slate-50"
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-semibold text-slate-900">
                              {c.awb}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {c.shipment.brandName || "—"}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {c.shipment.reasonCode}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                              {c.language}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                STATUS_BADGE[c.status] || "bg-slate-100 text-slate-800"
                              }`}
                            >
                              {c.status}
                            </span>
                            {c.outcome && (
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {c.outcome}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[200px] truncate px-3 py-2.5 text-slate-600">
                            {c.lastMessage?.text || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">
                            {new Date(c.updatedAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail Panel */}
          <div className="space-y-4 lg:col-span-5">
            {!detail ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                Select any conversation row to inspect shipment details, chat thread,
                timeline events, write-back status, and manual controls.
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-mono text-base font-bold text-slate-900">
                        {detail.awb}
                      </h2>
                      <Link
                        href={`/chat/${detail.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
                      >
                        Customer Chat <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                    <p className="text-xs text-slate-600">
                      {detail.shipment.brandName || "Brand"} •{" "}
                      {detail.shipment.customerNameMasked || "Customer"} •{" "}
                      {detail.shipment.city || "—"} ({detail.shipment.pincode || "—"}) • COD
                      ₹{detail.shipment.codAmount ?? 0}
                    </p>
                  </div>

                  <button
                    onClick={toggleTakeover}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                      detail.humanTakeover
                        ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
                        : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    {detail.humanTakeover ? "Human Takeover ON" : "Take Over"}
                  </button>
                </div>

                {feedback && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      feedback.type === "ok"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-rose-200 bg-rose-50 text-rose-900"
                    }`}
                  >
                    {feedback.text}
                  </div>
                )}

                {/* Chat Thread */}
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Chat Thread ({detail.messages.length})
                  </h3>
                  <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    {detail.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-lg p-2 ${
                          m.sender === "customer"
                            ? "ml-6 bg-emerald-50 border border-emerald-200"
                            : m.sender === "human"
                            ? "mr-6 bg-teal-50 border border-teal-200"
                            : "mr-6 bg-white border border-slate-200"
                        }`}
                      >
                        <div className="flex justify-between text-[10px] font-semibold uppercase text-slate-500">
                          <span>{m.sender}</span>
                          <span>
                            {new Date(m.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap text-slate-800">{m.text}</p>
                      </div>
                    ))}
                  </div>

                  {/* Human Send Box */}
                  <form onSubmit={sendHumanReply} className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={humanMessage}
                      onChange={(e) => setHumanMessage(e.target.value)}
                      disabled={detail.optedOut}
                      placeholder={
                        detail.optedOut
                          ? "Opted out — messaging blocked"
                          : "Send manual ops reply..."
                      }
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-emerald-600 focus:outline-none disabled:bg-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={detail.optedOut || !humanMessage.trim()}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </button>
                  </form>
                </div>

                {/* Manual Actions (Idempotent Write-back) */}
                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Manual TMS Actions (Idempotent)
                  </h3>

                  <div className="grid gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="font-medium text-slate-800">Schedule Reattempt</div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="date"
                        value={reattemptDate}
                        onChange={(e) => setReattemptDate(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <select
                        value={reattemptSlot}
                        onChange={(e) =>
                          setReattemptSlot(
                            e.target.value as "morning" | "afternoon" | "evening"
                          )
                        }
                        className="rounded border border-slate-300 px-2 py-1"
                      >
                        <option value="morning">morning</option>
                        <option value="afternoon">afternoon</option>
                        <option value="evening">evening</option>
                      </select>
                      <button
                        type="button"
                        disabled={!reattemptDate}
                        onClick={() =>
                          runManualAction({
                            action: "reattempt",
                            date: reattemptDate,
                            slot: reattemptSlot,
                          })
                        }
                        className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Schedule
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="font-medium text-slate-800">Update Address</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        placeholder="Line 1 (House/Flat)"
                        value={addrLine1}
                        onChange={(e) => setAddrLine1(e.target.value)}
                        className="col-span-2 rounded border border-slate-300 px-2 py-1"
                      />
                      <input
                        type="text"
                        placeholder="Landmark"
                        value={addrLandmark}
                        onChange={(e) => setAddrLandmark(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <input
                        type="text"
                        placeholder="City"
                        value={addrCity}
                        onChange={(e) => setAddrCity(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <input
                        type="text"
                        placeholder="6-digit Pincode"
                        value={addrPincode}
                        onChange={(e) => setAddrPincode(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <button
                        type="button"
                        disabled={!addrLine1 || !addrCity || !/^[1-9]\d{5}$/.test(addrPincode)}
                        onClick={() =>
                          runManualAction({
                            action: "address_update",
                            line1: addrLine1,
                            landmark: addrLandmark,
                            city: addrCity,
                            pincode: addrPincode,
                          })
                        }
                        className="rounded bg-teal-600 px-2.5 py-1 font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        Update Address
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => runManualAction({ action: "prepaid" })}
                      className="rounded-lg border border-emerald-600 px-2.5 py-1 font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      Switch Prepaid
                    </button>

                    <div className="flex items-center gap-1">
                      <select
                        value={rtoReason}
                        onChange={(e) => setRtoReason(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      >
                        <option value="customer_refused">customer_refused</option>
                        <option value="not_ordered">not_ordered</option>
                        <option value="unserviceable">unserviceable</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          runManualAction({ action: "rto", reason: rtoReason })
                        }
                        className="rounded-lg border border-amber-600 px-2.5 py-1 font-medium text-amber-800 hover:bg-amber-50"
                      >
                        Confirm RTO
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => runManualAction({ action: "opt_out" })}
                      className="rounded-lg border border-rose-600 px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50"
                    >
                      Opt-Out
                    </button>
                  </div>
                </div>

                {/* Outbound Voice Call (No-Reply Escalation Bonus) */}
                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <PhoneCall className="h-3.5 w-3.5 text-emerald-600" />
                    Outbound Voice Call (No-Reply Escalation)
                  </h3>
                  <div className="grid gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={voiceDtmf}
                        onChange={(e) => setVoiceDtmf(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      >
                        <option value="1">DTMF 1: Tomorrow Morning</option>
                        <option value="2">DTMF 2: Tomorrow Afternoon</option>
                        <option value="3">DTMF 3: Tomorrow Evening</option>
                        <option value="4">DTMF 4: Switch to Prepaid</option>
                        <option value="9">DTMF 9: Opt-Out (STOP)</option>
                      </select>
                      <button
                        type="button"
                        disabled={detail.optedOut}
                        onClick={() => triggerVoiceCall(true)}
                        className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Place & Simulate IVR
                      </button>
                      <button
                        type="button"
                        disabled={detail.optedOut}
                        onClick={() => triggerVoiceCall(false)}
                        className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Dial Only
                      </button>
                    </div>
                    <input
                      type="text"
                      value={voiceSpeech}
                      onChange={(e) => setVoiceSpeech(e.target.value)}
                      placeholder="Optional spoken reply (e.g. parso shaam ko aana / நாளை காலை)..."
                      className="rounded border border-slate-300 px-2 py-1"
                    />
                    {detail.voiceCalls && detail.voiceCalls.length > 0 && (
                      <div className="space-y-1 pt-1">
                        {detail.voiceCalls.map((vc) => (
                          <div
                            key={vc.id}
                            className="flex items-center justify-between rounded bg-slate-50 px-2 py-1 text-[11px]"
                          >
                            <span>
                              {vc.provider} ({vc.language}) •{" "}
                              {vc.dtmfOrSpeechInput || "ringing"}
                            </span>
                            <span className="font-semibold text-emerald-700">
                              {vc.outcome || vc.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Write-back Attempts */}
                <div className="border-t border-slate-200 pt-3">
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    Write-Back Attempts ({detail.writebackAttempts.length})
                  </h3>
                  {detail.writebackAttempts.length === 0 ? (
                    <p className="text-xs text-slate-500">No write-back attempts yet.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {detail.writebackAttempts.map((w) => (
                        <div
                          key={w.id}
                          className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">
                              {w.action}
                            </span>{" "}
                            <span className="font-mono text-[11px] text-slate-500">
                              #{w.idempotencyKeyShort}
                            </span>
                            {w.error && (
                              <div className="text-[11px] text-rose-700">{w.error}</div>
                            )}
                          </div>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              w.status === "CONFIRMED"
                                ? "bg-emerald-100 text-emerald-800"
                                : w.status === "FAILED"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {w.status} ({w.attempts})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Timeline */}
                <div className="border-t border-slate-200 pt-3">
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <Clock className="h-3.5 w-3.5 text-slate-500" />
                    Timeline ({detail.timelineEvents.length})
                  </h3>
                  <div className="max-h-40 space-y-1 overflow-y-auto text-xs">
                    {detail.timelineEvents.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-start justify-between gap-2 text-slate-600"
                      >
                        <span className="flex items-center gap-1.5">
                          <Activity className="h-3 w-3 shrink-0 text-emerald-600" />
                          {t.title}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {new Date(t.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function MetricCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: "emerald" | "amber" | "teal";
}) {
  const accentClass =
    accent === "emerald"
      ? "text-emerald-700"
      : accent === "amber"
      ? "text-amber-700"
      : accent === "teal"
      ? "text-teal-700"
      : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-[11px] font-medium text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-bold ${accentClass}`}>{value}</div>
    </div>
  );
}
