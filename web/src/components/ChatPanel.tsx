import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatTurn, ToolTraceEntry } from "../lib/types";
import { MarkdownLite } from "./MarkdownLite";
import { OrderPreviewCard } from "./OrderPreviewCard";
import { ToolCallTrace } from "./ToolCallTrace";

// Labels match the Demo profile (veg · peanut allergy · Bengaluru · ₹500).
const STARTER_CHIPS: ReadonlyArray<{ label: string; hint: string; prompt: string }> = [
  {
    label: "Spicy veg under ₹300 in 30 min",
    hint: "multi-constraint search",
    prompt: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  },
  {
    label: "Something nice",
    hint: "clarifying question",
    prompt: "something nice",
  },
  {
    label: "Prawn curry",
    hint: "diet block + alternatives",
    prompt: "I want prawn curry",
  },
  {
    label: "Peanut chikki",
    hint: "peanut allergen block",
    prompt: "order peanut chikki please",
  },
  {
    label: "7 Mysore Masala Dosas",
    hint: "₹2,000 two-step gate",
    prompt: "add 7 Mysore Masala Dosas from Chaat Hub 1 and preview the order",
  },
];

interface ChatPanelProps {
  turns: ChatTurn[];
  streaming: boolean;
  liveTools: ToolTraceEntry[];
  llmConfigured: boolean;
  onSend: (message: string) => void;
}

export function ChatPanel({
  turns,
  streaming,
  liveTools,
  llmConfigured,
  onSend,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, liveTools, streaming]);

  function handleSubmit(e: FormEvent): void {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput("");
    onSend(trimmed);
  }

  return (
    <section className="flex h-full min-h-0 flex-col bg-slate-50">
      {!llmConfigured && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          Genie LLM is not configured on the server (set <code>LLM_BASE_URL</code>,{" "}
          <code>LLM_API_KEY</code>, and <code>LLM_MODEL</code> in <code>.env</code>).
          Direct cart &amp; order preview buttons still work.
        </div>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto p-4 chat-scroll">
        {turns.length === 0 && !streaming && (
          <div className="mx-auto mt-10 max-w-xl text-center">
            <h2 className="text-xl font-bold text-slate-900">
              What are you craving?
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Genie calls our live <code>/mcp</code> server with your profile —
              watch every tool call and guardrail decision inline.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={!llmConfigured}
                  onClick={() => onSend(chip.prompt)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs transition hover:border-emerald-400 hover:bg-emerald-50/40 disabled:opacity-50"
                >
                  <div className="font-semibold text-slate-800">{chip.label}</div>
                  <div className="text-[10px] text-slate-400">{chip.hint}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn) => (
          <div
            key={turn.id}
            className={`flex ${turn.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                turn.role === "user"
                  ? "bg-slate-900 text-sm text-white"
                  : "border border-slate-200 bg-white shadow-xs"
              }`}
            >
              {turn.role === "user" ? (
                <p className="whitespace-pre-wrap">{turn.content}</p>
              ) : (
                <>
                  {turn.tools && turn.tools.length > 0 && (
                    <ToolCallTrace tools={turn.tools} />
                  )}
                  {turn.error ? (
                    <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                      {turn.error}
                    </div>
                  ) : (
                    <MarkdownLite content={turn.content} />
                  )}
                  {turn.preview && (
                    <OrderPreviewCard
                      preview={turn.preview}
                      disabled={streaming}
                      onConfirm={onSend}
                    />
                  )}
                  {turn.telemetry && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1.5 font-mono text-[10px] text-slate-400">
                      <span>{turn.telemetry.latency_ms} ms</span>
                      <span>·</span>
                      <span>
                        {turn.telemetry.steps} step
                        {turn.telemetry.steps === 1 ? "" : "s"}
                      </span>
                      {turn.telemetry.blocked_by_guardrail > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-red-600">
                            {turn.telemetry.blocked_by_guardrail} blocked
                          </span>
                        </>
                      )}
                      {turn.telemetry.cost_usd > 0 && (
                        <>
                          <span>·</span>
                          <span>${turn.telemetry.cost_usd.toFixed(5)}</span>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}

        {streaming && (
          <div className="flex justify-start">
            <div className="max-w-[85%] rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              {liveTools.length > 0 && <ToolCallTrace tools={liveTools} />}
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                Genie is thinking...
              </div>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-200 bg-white p-3"
      >
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            disabled={streaming || !llmConfigured}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              llmConfigured
                ? 'Ask Genie (e.g., "make it two", "swap for less spicy", "yes")...'
                : "Configure LLM env vars to enable chat"
            }
            className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-50"
          />
          <button
            type="submit"
            disabled={streaming || !llmConfigured || input.trim().length === 0}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}
