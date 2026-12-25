import { useState } from "react";
import type { ToolTraceEntry } from "../lib/types";

export function ToolCallTrace({ tools }: { tools: ToolTraceEntry[] }) {
  const labels: Record<string, string> = {
    search_restaurants: "Local restaurant search", get_menu: "Menu lookup",
    add_to_cart: "Cart update", view_cart: "Cart check", preview_order: "Order review",
    place_order: "Checkout", track_order: "Delivery status", cancel_order: "Cancellation",
  };
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  if (tools.length === 0) return null;

  return (
    <div className="mb-2 space-y-1.5">
      {tools.map((entry, idx) => {
        const isOpen = openIndex === idx;
        const pending = !entry.result && !entry.isError && !entry.guardrailCode;
        const isBlocked = Boolean(entry.guardrailCode) || entry.isError;

        return (
          <div
            key={`${entry.tool}-${idx}`}
            className={`rounded-lg border text-xs ${
              isBlocked
                ? "border-red-200 bg-red-50/70"
                : "border-emerald-200 bg-emerald-50/50"
            }`}
          >
            <button
              type="button"
              aria-expanded={isOpen} onClick={() => setOpenIndex(isOpen ? null : idx)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    isBlocked
                      ? "bg-red-600 text-white"
                      : pending ? "bg-amber-100 text-amber-900" : "bg-emerald-700 text-white"
                  }`}
                >
                  {entry.guardrailSource === "confirmation_gate"
                    ? "GATE BLOCKED"
                    : entry.guardrailCode
                      ? "BLOCKED"
                      : entry.isError
                        ? "ERROR"
                        : pending ? "Working" : "Done"}
                </span>
                <span className="truncate font-mono font-medium text-slate-800">
                  {labels[entry.tool] ?? entry.tool}
                </span>
                {entry.guardrailCode && (
                  <span className="truncate font-mono text-[11px] text-red-700">
                    {entry.guardrailCode}
                  </span>
                )}
              </div>
              <span className="shrink-0 text-[11px] text-slate-500">
                {isOpen ? "Hide" : "Details"}
              </span>
            </button>

            {isOpen && (
              <div className="space-y-2 border-t border-slate-200/70 bg-white/80 px-2.5 py-2 font-mono text-[11px] text-slate-700">
                <div>
                  <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase text-slate-400">
                    {entry.tool} · Arguments
                  </div>
                  <pre className="max-h-36 overflow-auto rounded bg-slate-900 p-2 text-slate-100">
                    {JSON.stringify(entry.args, null, 2)}
                  </pre>
                </div>
                {entry.result && (
                  <div>
                    <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase text-slate-400">
                      Result
                    </div>
                    <pre className="max-h-48 overflow-auto rounded bg-slate-900 p-2 text-slate-100">
                      {JSON.stringify(entry.result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
