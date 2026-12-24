import type { CartView, OrderDetail, OrderSummaryRow } from "../lib/types";
import { OrderStatusCard } from "./OrderStatusCard";

interface LiveCartPanelProps {
  token: string;
  cart: CartView | null;
  orders: OrderSummaryRow[];
  activeOrderId: string | null;
  busy: boolean;
  cartError: string | null;
  onUpdateQty: (dishId: string, nextQty: number) => void;
  onPreview: () => void;
  onSelectOrder: (orderId: string) => void;
  onOrderUpdated: (order: OrderDetail) => void;
  onCloseTracker: () => void;
}

export function LiveCartPanel({
  token,
  cart,
  orders,
  activeOrderId,
  busy,
  cartError,
  onUpdateQty,
  onPreview,
  onSelectOrder,
  onOrderUpdated,
  onCloseTracker,
}: LiveCartPanelProps) {
  return (
    <aside className="flex h-full flex-col gap-4 overflow-y-auto border-l border-slate-200 bg-white p-4 chat-scroll">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Live Cart
          </h2>
          {cart && cart.lines.length > 0 && (
            <span className="text-xs font-medium text-slate-500">
              ETA ~{cart.eta_minutes} min
            </span>
          )}
        </div>

        {cartError && (
          <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
            {cartError}
          </div>
        )}

        {!cart || cart.lines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
            Your cart is empty. Ask Genie to add something safe for your profile.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-3">
            {cart.restaurant && (
              <div className="mb-2 border-b border-slate-200 pb-2">
                <div className="text-sm font-semibold text-slate-900">
                  {cart.restaurant.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {cart.restaurant.city} · {cart.restaurant.distance_km} km
                </div>
                {cart.restaurant.cross_city && cart.restaurant.eta_warning && (
                  <div className="mt-1.5 rounded bg-amber-100 px-2 py-1 text-[11px] text-amber-900">
                    {cart.restaurant.eta_warning}
                  </div>
                )}
              </div>
            )}

            {cart.unverified_warning && (
              <div className="mb-2 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800 border border-amber-200">
                {cart.unverified_warning}
              </div>
            )}

            <div className="divide-y divide-slate-200/70">
              {cart.lines.map((line) => (
                <div
                  key={line.dish_id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-slate-900">
                      {line.dish_name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ₹{line.unit_price} each
                    </div>
                    {!line.safe_for_user && line.blocked_reason && (
                      <div className="text-[10px] font-medium text-red-600">
                        Blocked: {line.blocked_reason}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onUpdateQty(line.dish_id, Math.max(0, line.quantity - 1))
                      }
                      className="h-6 w-6 rounded border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="w-5 text-center text-xs font-semibold">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(line.dish_id, line.quantity + 1)}
                      className="h-6 w-6 rounded border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      title="Remove item"
                      onClick={() => onUpdateQty(line.dish_id, 0)}
                      className="ml-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Delivery</span>
                <span className="text-emerald-700">₹0 (Free)</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Taxes</span>
                <span>₹0 (Included)</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-sm font-bold text-slate-900">
                <span>Total</span>
                <span>₹{cart.total}</span>
              </div>
            </div>

            {cart.exceeds_budget && cart.budget !== null && (
              <div className="mt-2 rounded-lg bg-amber-100 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                Over your ₹{cart.budget} default budget
              </div>
            )}

            {cart.requires_high_value_confirm && (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                Total exceeds ₹2,000 — requires 2-step confirmation before
                placing.
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={onPreview}
              className="mt-3 w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
            >
              Preview Order
            </button>
          </div>
        )}
      </div>

      {activeOrderId && (
        <OrderStatusCard
          orderId={activeOrderId}
          token={token}
          onStatusChange={onOrderUpdated}
          onClose={onCloseTracker}
        />
      )}

      <div>
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          Recent Orders
        </h2>
        {orders.length === 0 ? (
          <div className="text-xs text-slate-400">No orders placed yet.</div>
        ) : (
          <div className="space-y-1.5">
            {orders.map((order) => (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order.id)}
                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                  activeOrderId === order.id
                    ? "border-emerald-300 bg-emerald-50/70"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-800">
                    {order.restaurantName}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    ₹{order.totalAmount} ·{" "}
                    {new Date(order.createdAt).toLocaleTimeString()}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  {order.status}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
