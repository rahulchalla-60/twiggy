import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatTurn, ToolTraceEntry } from "../lib/types";
import { MarkdownLite } from "./MarkdownLite";
import { OrderPreviewCard } from "./OrderPreviewCard";
import { ToolCallTrace } from "./ToolCallTrace";

const STARTER_CHIPS = [
  { label: "Local favourites", hint: "See three picks near you", prompt: "Suggest me some" },
  { label: "Spicy & quick", hint: "Under ₹300 · within 30 min", prompt: "Suggest something spicy and vegetarian under 300 within 30 minutes" },
  { label: "Something sweet", hint: "Dessert under ₹150", prompt: "Suggest desserts under 150" },
];

interface Pick {
  restaurant: string;
  dish: { id: string; name: string; veg_type: string; price: number; eta_minutes: number; rating: number; spice_level: number };
}

function Recommendations({ picks, disabled, onSend }: { picks: Pick[]; disabled: boolean; onSend: (message: string) => void }) {
  return (
    <div className="grid gap-2">
      <h3 className="font-semibold text-emerald-950">Local picks for you</h3>
      {picks.map(({ dish, restaurant }, index) => (
        <article key={dish.id} className="rounded-2xl border border-orange-100 bg-[#fffaf1] p-4 shadow-xs">
          <div className="flex items-start justify-between gap-4">
            <div><strong className="text-sm text-slate-900">{index + 1}. {dish.name}</strong>
              <p className="text-xs text-slate-600">{restaurant}</p></div>
            <strong>₹{dish.price}</strong>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700">{dish.veg_type === "nonveg" ? "Non-veg" : dish.veg_type === "egg" ? "Egg" : "Veg"} · ★ {dish.rating} · {dish.eta_minutes} min · Spice {dish.spice_level}/5</span>
            <button type="button" disabled={disabled} aria-label={"Add " + dish.name + " and preview"}
              onClick={() => onSend(String(index + 1))}
              className="rounded-full bg-emerald-800 px-4 py-2 font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
              Add #{index + 1} &amp; preview
            </button>
          </div>
        </article>
      ))}
      {!disabled && <button type="button" onClick={() => onSend("Show more")}
        className="rounded-xl border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-50">
        Show more options
      </button>}
    </div>
  );
}

interface ChatPanelProps {
  city: string;
  draft: string;
  cartBusy: boolean;
  orders: { id: string; status: string; restaurantName: string }[];
  turns: ChatTurn[];
  streaming: boolean;
  liveTools: ToolTraceEntry[];
  llmConfigured: boolean;
  onSend: (message: string) => void;
}

export function ChatPanel({
  city, draft, orders, cartBusy, turns,
  streaming,
  liveTools,
  llmConfigured,
  onSend,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, liveTools, streaming, draft]);

  function handleSubmit(e: FormEvent): void {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput("");
    onSend(trimmed);
  }

  return (
    <section className="flex h-full min-h-0 flex-col bg-gradient-to-b from-[#fff7e7] via-[#fffdf8] to-emerald-50/60">
      {!llmConfigured && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          Chat is temporarily unavailable. You can still review your cart and orders.        </div>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto p-4 chat-scroll">
        {turns.length === 0 && !streaming && (
          <div className="mx-auto mt-[7vh] max-w-2xl text-center">
            <div className="mx-auto mb-5 grid size-16 place-items-center rounded-[22px] bg-emerald-900 text-3xl text-amber-200 shadow-lg" aria-hidden="true">✦</div>
            <p className="mb-3 text-xs font-bold uppercase tracking-[.18em] text-emerald-800">Around {city}</p>
            <h2 className="font-serif text-4xl tracking-tight text-emerald-950 sm:text-5xl">What are you craving?</h2>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">
              Tell me your budget and how soon you want to eat. You’ll review your cart before ordering.
            </p>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={!llmConfigured}
                  onClick={() => onSend(chip.prompt)}
                  className="rounded-2xl border border-orange-100 bg-white px-4 py-5 text-left text-sm shadow-sm hover:-translate-y-1 transition hover:border-emerald-400 hover:bg-emerald-50/40 disabled:opacity-50"
                >
                  <div className="font-semibold text-slate-800">{chip.label}</div>
                  <div className="mt-1 text-xs text-slate-600">{chip.hint}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, index) => {
          const previous = turns[index - 1];
          const last = turns.at(-1) === turn;
          const clarifying = turns[index + 2]?.content.endsWith("Which option number would you like?") && index + 2 === turns.length - 1;
          const retrySearch = last && previous?.role === "user" &&
            /try again shortly|try the search again/i.test(turn.content) &&
            /suggest|show|more|recommend|available|options|menu|dessert/i.test(previous.content) &&
            !turn.tools?.some(t => t.tool !== "search_restaurants");
          const result = turn.tools?.find((entry) => Array.isArray(entry.result?.suggestions))?.result;
          const picks = result?.suggestions as Pick[] | undefined;
          const placedId = turn.tools?.find((entry) => entry.tool === "place_order" && !entry.isError)?.result?.id;
          const order = orders.find((row) => row.id === placedId);
          return (
          <div
            key={turn.id}
            className={`flex ${turn.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`min-w-0 max-w-[96%] sm:max-w-[85%] rounded-2xl px-4 py-3 ${
                turn.role === "user"
                  ? "bg-emerald-950 text-sm text-white"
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
                    picks?.length ? <>
                      {typeof result?.reason === "string" && result.reason && <p className="mb-3 text-sm text-slate-700">{result.reason}</p>}
                      <Recommendations picks={picks} disabled={streaming || cartBusy || (!last && !clarifying)} onSend={onSend} />
                      {typeof result?.unverified_warning === "string" && <p className="mt-2 text-sm text-amber-900">{result.unverified_warning}</p>}
                    </> : <MarkdownLite content={turn.content} />
                  )}
                  {retrySearch && <button type="button" disabled={streaming || cartBusy}
                    onClick={() => onSend(previous.content)}
                    className="mt-3 rounded-full bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">
                    Retry search
                  </button>}
                  {turn.preview && (
                    <OrderPreviewCard
                      preview={turn.preview}
                      disabled={streaming || cartBusy || !last}
                      onConfirm={onSend}
                    />
                  )}
                  {order && <div role="status" className="mt-3 rounded-xl bg-emerald-900 p-4 text-sm text-white">
                    <p className="text-xs text-emerald-100">{order.restaurantName} · Order status</p>
                    <strong className="capitalize">{order.status.replaceAll("_", " ").toLowerCase()}</strong>
                  </div>}
                  {turn.telemetry && (
                    <details className="mt-2 text-xs text-slate-500"><summary className="cursor-pointer">Turn details</summary>
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1.5 font-mono mt-1 text-xs text-slate-600">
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
                    </details>
                  )}
                </>
              )}
            </div>
          </div>
          );
        })}
        {streaming && (
          <div className="flex justify-start">
            <div className="min-w-0 max-w-[96%] sm:max-w-[85%] rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              {liveTools.length > 0 && <ToolCallTrace tools={liveTools} />}
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                <span role="status" className="whitespace-pre-wrap">{draft || (liveTools.at(-1)?.tool === "search_restaurants" ? "Checking local dishes against your preferences…" : liveTools.length ? "Updating your order…" : "Reading your message…")}</span>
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
        <div className="mx-auto flex max-w-3xl gap-2">
          <input
            type="text"
            value={input}
            disabled={cartBusy || streaming || !llmConfigured}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              llmConfigured
                ? 'Ask Genie (e.g., "make it two", "swap for less spicy", "yes")...'
                : "Chat unavailable"
            }
            aria-label="Message Genie" className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-50"
          />
          <button
            type="submit"
            disabled={cartBusy || streaming || !llmConfigured || input.trim().length === 0}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}
