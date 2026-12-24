import type { OrderPreview } from "../lib/types";

interface OrderPreviewCardProps {
  preview: OrderPreview;
  disabled: boolean;
  onConfirm: (message: string) => void;
}

export function OrderPreviewCard({
  preview,
  disabled,
  onConfirm,
}: OrderPreviewCardProps) {
  const isHighValueStep1 = preview.status === "awaiting_high_value_confirm";

  return (
    <div
      className={`mt-2.5 rounded-xl border p-3.5 text-sm shadow-xs ${
        isHighValueStep1
          ? "border-amber-300 bg-amber-50/60"
          : "border-emerald-300 bg-white"
      }`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {isHighValueStep1
              ? "High-Value Step 1 of 2 (> ₹2,000)"
              : "Order Preview — Ready to Confirm"}
          </div>
          <div className="font-semibold text-slate-900">
            {preview.restaurant.name}{" "}
            <span className="text-xs font-normal text-slate-500">
              · {preview.restaurant.city}
            </span>
          </div>
        </div>
        <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white">
          ₹{preview.total}
        </span>
      </div>

      {preview.restaurant.cross_city && preview.restaurant.eta_warning && (
        <div className="mb-2 rounded-lg border border-amber-200 bg-amber-100/70 px-2.5 py-1.5 text-xs text-amber-900">
          {preview.restaurant.eta_warning}
        </div>
      )}

      {preview.unverified_warning && (
        <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
          {preview.unverified_warning}
        </div>
      )}

      <div className="divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1 text-xs">
        {preview.lines.map((line) => (
          <div key={line.dish_id} className="flex justify-between py-1">
            <span>
              {line.quantity} × {line.dish_name}
            </span>
            <span className="font-medium">₹{line.line_total}</span>
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          To: <strong className="text-slate-800">{preview.delivery_address}</strong>
        </span>
        <span>ETA ~{preview.eta_minutes} min · {preview.pricing_note}</span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-slate-400">
          ID: {preview.confirmation_id.slice(0, 8)}…
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            onConfirm(
              isHighValueStep1
                ? `Yes, I explicitly confirm the high-value total of ₹${preview.total} for step 2 confirmation (ID: ${preview.confirmation_id}).`
                : `Yes, place my order now (confirmation ID: ${preview.confirmation_id}).`,
            )
          }
          className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50 ${
            isHighValueStep1
              ? "bg-amber-600 hover:bg-amber-700"
              : "bg-emerald-600 hover:bg-emerald-700"
          }`}
        >
          {isHighValueStep1
            ? `Step 1: Confirm ₹${preview.total}`
            : `Confirm & Place Order (₹${preview.total})`}
        </button>
      </div>
    </div>
  );
}
