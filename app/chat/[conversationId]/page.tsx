"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Send,
  ShieldAlert,
  UserCheck,
  UserRound,
} from "lucide-react";

interface ChatMessage {
  id: string;
  sender: "agent" | "customer" | "human" | "system";
  text: string;
  language: string | null;
  createdAt: string;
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
  shipment: {
    brandName: string | null;
    reasonCode: string;
    city: string | null;
    pincode: string | null;
    codAmount: number | null;
    customerNameMasked: string | null;
  };
  messages: ChatMessage[];
}

export default function CustomerChatPage() {
  const params = useParams<{ conversationId: string }>();
  const conversationId = params.conversationId;

  const [conv, setConv] = useState<ConversationDetail | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadConversation = useCallback(async () => {
    try {
      const res = await fetch(`/api/conversations/${conversationId}`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error || "Conversation not found");
        return;
      }
      const data = await res.json();
      setConv(data.conversation);
      setError(null);
    } catch {
      setError("Failed to load conversation");
    }
  }, [conversationId]);

  useEffect(() => {
    loadConversation();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadConversation();
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [loadConversation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conv?.messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending || !conv) return;

    const optimisticId = `temp-${Date.now()}`;
    const optimisticMsg: ChatMessage = {
      id: optimisticId,
      sender: "customer",
      text,
      language: conv.language,
      createdAt: new Date().toISOString(),
    };

    setSending(true);
    setInput("");
    setConv((prev) =>
      prev ? { ...prev, messages: [...prev.messages, optimisticMsg] } : prev
    );

    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error || "Failed to send message");
        await loadConversation();
        return;
      }
      const data = await res.json();
      setConv((prev) => {
        if (!prev) return prev;
        const withoutTemp = prev.messages.filter((m) => m.id !== optimisticId);
        const nextMessages = [...withoutTemp];
        if (data.customerMessage) nextMessages.push(data.customerMessage);
        if (data.agentMessage) nextMessages.push(data.agentMessage);
        return {
          ...prev,
          status: data.conversation?.status ?? prev.status,
          state: data.conversation?.state ?? prev.state,
          language: data.conversation?.language ?? prev.language,
          outcome: data.conversation?.outcome ?? prev.outcome,
          humanTakeover: data.conversation?.humanTakeover ?? prev.humanTakeover,
          optedOut: data.conversation?.optedOut ?? prev.optedOut,
          messages: nextMessages,
        };
      });
      setError(null);
    } catch {
      setError("Network error while sending");
      await loadConversation();
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-200">
      <div className="mx-auto flex h-screen w-full max-w-2xl flex-col bg-[#efeae2] shadow-xl">
        {/* WhatsApp-style Header */}
        <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="rounded-full p-1.5 text-emerald-100 hover:bg-white/10"
              title="Back to Home"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <Image
              src="/logo.png"
              alt="Dellivery NDR"
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-full bg-white object-contain p-0.5"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold">
                  Dellivery Support • {conv?.shipment.brandName || "Order"}
                </h1>
                {conv && (
                  <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] uppercase">
                    {conv.language}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-emerald-100">
                AWB: {conv?.awb || "..."} • {conv?.shipment.reasonCode || ""} •{" "}
                {conv?.status || ""}
              </p>
            </div>
          </div>

          <Link
            href="/ops"
            className="shrink-0 rounded-md bg-white/15 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/25"
          >
            Ops Console
          </Link>
        </header>

        {/* Status Notices */}
        {conv?.humanTakeover && !conv.optedOut && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <UserCheck className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Human takeover active — an ops specialist is handling this chat (AI
              auto-reply paused).
            </span>
          </div>
        )}

        {conv?.optedOut && (
          <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-700" />
            <span>
              Opted out (STOP). No further automated or reminder messages will be sent.
            </span>
          </div>
        )}

        {error && (
          <div className="bg-rose-50 px-4 py-2 text-xs text-rose-800">{error}</div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-4 sm:px-5">
          {!conv ? (
            <p className="text-center text-sm text-slate-600">Loading chat...</p>
          ) : (
            conv.messages.map((m) => {
              const isCustomer = m.sender === "customer";
              const isHuman = m.sender === "human";
              const isSystem = m.sender === "system";

              if (isSystem) {
                return (
                  <div key={m.id} className="flex justify-center">
                    <span className="rounded-full bg-white/80 px-3 py-1 text-[11px] text-slate-600 shadow-sm">
                      {m.text}
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={m.id}
                  className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[82%] rounded-xl px-3.5 py-2 text-sm shadow-sm ${
                      isCustomer
                        ? "rounded-tr-none bg-[#d9fdd3] text-slate-900"
                        : isHuman
                        ? "rounded-tl-none border border-teal-200 bg-teal-50 text-slate-900"
                        : "rounded-tl-none bg-white text-slate-900"
                    }`}
                  >
                    <div className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {isCustomer ? (
                        <>
                          <UserRound className="h-3 w-3" />
                          Customer
                        </>
                      ) : isHuman ? (
                        <>
                          <UserCheck className="h-3 w-3 text-teal-700" />
                          Ops Specialist
                        </>
                      ) : (
                        <>
                          <Bot className="h-3 w-3 text-emerald-700" />
                          Dellivery AI
                        </>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {m.text}
                    </p>
                    <div className="mt-1 text-right text-[10px] text-slate-500">
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={handleSend}
          className="flex items-center gap-2 border-t border-slate-300 bg-[#f0f2f5] px-3 py-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              conv?.optedOut
                ? "Customer opted out (STOP)"
                : "Type customer reply (English, Hinglish, हिंदी, தமிழ்)..."
            }
            disabled={sending || !conv || conv.optedOut}
            className="flex-1 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none disabled:bg-slate-100"
          />
          <button
            type="submit"
            disabled={sending || !input.trim() || !conv || conv.optedOut}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#075e54] text-white hover:bg-[#064e46] disabled:opacity-50"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
