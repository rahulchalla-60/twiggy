import { useEffect, useState } from "react";
import { cancelOrderApi, streamSse } from "../lib/api";
import type { OrderDetail } from "../lib/types";

const STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

interface OrderStatusCardProps {
  orderId: string;
  token: string;
  onStatusChange?: (order: OrderDetail) => void;
  onClose?: () => void;
}

export function OrderStatusCard({
  orderId,
  token,
  onStatusChange,
  onClose,
}: OrderStatusCardProps) {
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);

    streamSse(`/api/orders/${orderId}/stream`, {
      method: "GET",
      token,
      signal: controller.signal,
      onEvent: ({ event, data }) => {
        if (event === "status" || event === "done") {
          const detail = data as unknown as OrderDetail;
          setOrder(detail);
          onStatusChange?.(detail);
        } else if (event === "error") {
          setError(
            typeof data.message === "string"
              ? data.message
              : "Order tracking stream interrupted.",
          );
        }
      },
    }).catch((err: unknown) => {
      if (controller.signal.aborted) return;
      setError(
        err instanceof Error ? err.message : "Failed to track order live.",
      );
    });

    return () => controller.abort();
  }, [orderId, token]);

  async function handleCancel(): Promise<void> {
    if (!order) return;
    setCancelling(true);
    setError(null);
    try {
      const updated = await cancelOrderApi(token, order.id);
      setOrder(updated);
      onStatusChange?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel order.");
    } finally {
      setCancelling(false);
    }
  }

  const stageIndex = order
    ? STAGES.indexOf(order.status as (typeof STAGES)[number])
    : -1;
  const canCancel =
    order !== null &&
    (order.status === "PLACED" || order.status === "ACCEPTED");

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xs">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Live Order Tracker (SSE)
          </div>
          <div className="text-sm font-semibold text-slate-900">
            {order ? order.restaurant_name : "Loading order..."}
          </div>
          {order && (
            <div className="text-[11px] text-slate-500">
              ₹{order.total} · ETA ~{order.eta_minutes} min ·{" "}
              {order.delivery_address}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {order && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                order.status === "CANCELLED"
                  ? "bg-red-100 text-red-700"
                  : order.status === "DELIVERED"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-sky-100 text-sky-700"
              }`}
            >
              {order.status}
            </span>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {order && order.status !== "CANCELLED" && (
        <div className="my-2.5 grid grid-cols-5 gap-1">
          {STAGES.map((stage, idx) => {
            const active = idx <= stageIndex;
            return (
              <div key={stage} className="text-center">
                <div
                  className={`mb-1 h-1.5 rounded-full ${
                    active ? "bg-emerald-500" : "bg-slate-200"
                  }`}
                />
                <div
                  className={`truncate text-[9px] font-medium ${
                    active ? "text-emerald-700" : "text-slate-400"
                  }`}
                >
                  {stage.replaceAll("_", " ")}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {order && order.timeline.length > 0 && (
        <div className="mt-2 max-h-28 space-y-1 overflow-auto border-t border-slate-100 pt-2">
          {order.timeline.map((event) => (
            <div
              key={`${event.status}-${event.occurred_at}`}
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <span className="font-medium text-slate-700">
                {event.status}
                {event.note ? (
                  <span className="font-normal text-slate-500">
                    {" "}
                    — {event.note}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-slate-400">
                {new Date(event.occurred_at).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-2 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700">
          {error}
        </div>
      )}

      {canCancel && (
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            disabled={cancelling}
            onClick={() => void handleCancel()}
            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
          >
            {cancelling ? "Cancelling..." : "Cancel Order"}
          </button>
        </div>
      )}
    </div>
  );
}
