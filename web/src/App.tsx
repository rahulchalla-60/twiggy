import { useCallback, useEffect, useRef, useState } from "react";
import { AuthPage } from "./components/AuthPage";
import { ChatPanel } from "./components/ChatPanel";
import { LiveCartPanel } from "./components/LiveCartPanel";
import { ProfileBar } from "./components/ProfileBar";
import {
  fetchCart,
  fetchMeta,
  fetchOrders,
  fetchProfile,
  streamSse,
  updateCartItem,
} from "./lib/api";
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from "./lib/session";
import type {
  AppMeta,
  CartView,
  ChatTurn,
  OrderDetail,
  OrderPreview,
  OrderSummaryRow,
  ToolTraceEntry,
  TurnTelemetry,
  UserProfile,
} from "./lib/types";

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function App() {
  const activeStream = useRef<AbortController | null>(null);
  const accountVersion = useRef(0);
  const [mobileCart, setMobileCart] = useState(false);

  function resetConversation(): void {
    activeStream.current?.abort();
    activeStream.current = null;
    setStreaming(false);
    setLiveTools([]);
    setSessionId(undefined);
    setTurns([]);
    setMobileCart(false);
  }

  function clearPreviews(): void {
    setTurns((history) => history.map((turn) => turn.preview ? { ...turn, preview: undefined } : turn));
  }
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [unverifiedAllergens, setUnverifiedAllergens] = useState<string[]>([]);
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [liveTools, setLiveTools] = useState<ToolTraceEntry[]>([]);

  const [cart, setCart] = useState<CartView | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderSummaryRow[]>([]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);

  useEffect(() => {
    fetchMeta()
      .then(setMeta)
      .catch(() => setMeta({ eval_mode: false, llm_configured: false }));
  }, []);

  const refreshSideState = useCallback(async (activeToken: string) => {
    const version = accountVersion.current;
    const [nextCart, nextOrders] = await Promise.all([
      fetchCart(activeToken),
      fetchOrders(activeToken),
    ]);
    if (version !== accountVersion.current) return;
    setCart(nextCart);
    setOrders(nextOrders.orders);
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoadingAuth(false);
      return;
    }

    let cancelled = false;
    setLoadingAuth(true);
    fetchProfile(token)
      .then(async (prof) => {
        if (cancelled) return;
        setUser(prof.user);
        setUnverifiedAllergens(prof.unverified_allergens);
        await refreshSideState(token);
      })
      .catch(() => {
        if (cancelled) return;
        clearStoredToken();
        setToken(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingAuth(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, refreshSideState]);

  function handleAuthenticated(nextToken: string): void {
    setStoredToken(nextToken);
    setToken(nextToken);
    resetConversation();
    setActiveOrderId(null);
  }

  function handleLogout(): void {
    accountVersion.current += 1;
    resetConversation();
    clearStoredToken();
    setToken(null);
    setUser(null);
    setCart(null);
    setCartBusy(false);
    setCartError(null);
    setOrders([]);
    setActiveOrderId(null);
  }

  async function handleSendMessage(message: string): Promise<void> {
    if (!token || activeStream.current || cartBusy) return;
    const controller = new AbortController();
    activeStream.current = controller;
    setMobileCart(false);
    setTurns((prev) => [
      ...prev,
      { id: makeId(), role: "user", content: message },
    ]);
    setDraft("");
    setStreaming(true);
    setLiveTools([]);

    const collectedTools: ToolTraceEntry[] = [];
    let latestPreview: OrderPreview | undefined;
    let replyText = "";
    let telemetry: TurnTelemetry | undefined;
    let turnError: string | undefined;

    try {
      await streamSse("/api/chat", {
        signal: controller.signal,
        method: "POST",
        token,
        body: {
          message,
          ...(sessionId ? { session_id: sessionId } : {}),
        },
        onEvent: ({ event, data }) => {
          if (controller.signal.aborted) return;
          if (event === "delta") {
            const chunk = String(data.text ?? "");
            setDraft((previous) => previous + chunk);
          } else if (event === "tool_start") {
            setDraft("");
            collectedTools.push({
              tool: String(data.tool ?? "tool"),
              args: (data.args as Record<string, unknown>) ?? {},
              isError: false,
            });
            setLiveTools([...collectedTools]);
          } else if (event === "guardrail_block") {
            const target = [...collectedTools]
              .reverse()
              .find((t) => t.tool === data.tool);
            if (target) {
              target.isError = true;
              target.guardrailCode = String(data.code ?? "BLOCKED");
              target.guardrailMessage = String(data.message ?? "");
              target.guardrailSource =
                data.source === "confirmation_gate"
                  ? "confirmation_gate"
                  : "backend";
              setLiveTools([...collectedTools]);
            }
          } else if (event === "tool_result") {
            const target = [...collectedTools]
              .reverse()
              .find((t) => t.tool === data.tool && t.result === undefined);
            if (target) {
              target.isError = Boolean(data.is_error);
              target.result = (data.result as Record<string, unknown>) ?? {};
              setLiveTools([...collectedTools]);
            }
            if (data.tool === "place_order" && !data.is_error) {
              clearPreviews();
              latestPreview = undefined;
              const placed = data.result as { id?: string } | undefined;
              if (placed?.id) {
                setActiveOrderId(placed.id);
              }
            }
          } else if (event === "order_preview") {
            clearPreviews();
            latestPreview = data.preview as OrderPreview;
          } else if (event === "cart_update") {
            clearPreviews();
            latestPreview = undefined;
            setCart(data.cart as unknown as CartView);
          } else if (event === "text") {
            replyText = String(data.text ?? "");
          } else if (event === "done") {
            if (typeof data.session_id === "string") {
              setSessionId(data.session_id);
            }
            if (typeof data.reply === "string") {
              replyText = data.reply;
            }
            telemetry = data.telemetry as TurnTelemetry | undefined;
          } else if (event === "error") {
            turnError = String(data.message ?? "Agent request failed.");
          }
        },
      });
    } catch (err) {
      turnError = err instanceof Error ? err.message : "Failed to reach Genie.";
    } finally {
      if (controller.signal.aborted) return;
      activeStream.current = null;
      setStreaming(false);
      setLiveTools([]);
      setTurns((prev) => [
        ...prev,
        {
          id: makeId(),
          role: "assistant",
          content: replyText,
          tools: collectedTools,
          preview: latestPreview,
          telemetry,
          error: turnError,
        },
      ]);
      void refreshSideState(token);
    }
  }

  async function handleUpdateCartQty(
    dishId: string,
    nextQty: number,
  ): Promise<void> {
    if (!token) return;
    const version = accountVersion.current;
    setCartBusy(true);
    setCartError(null);
    try {
      const updated = await updateCartItem(token, {
        dish_id: dishId,
        quantity: nextQty,
        mode: "set",
      });
      if (version !== accountVersion.current) return;
      clearPreviews();
      setCart(updated);
    } catch (err) {
      if (version !== accountVersion.current) return;
      setCartError(
        err instanceof Error ? err.message : "Could not update cart.",
      );
    } finally {
      if (version === accountVersion.current) setCartBusy(false);
    }
  }

  function handleDirectPreview(): void {
    // Route through Genie chat so the preview tool result is persisted in chat_messages
    // and ConfirmationGate unlocks cleanly on the user's next click or typed "yes".
    void handleSendMessage("Please preview my current cart order.");
  }

  function handleOrderUpdated(detail: OrderDetail): void {
    setOrders((prev) =>
      prev.map((row) =>
        row.id === detail.id ? { ...row, status: detail.status } : row,
      ),
    );
  }

  if (loadingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!token || !user) {
    return <AuthPage meta={meta} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-slate-50">
      <ProfileBar
        user={user}
        unverifiedAllergens={unverifiedAllergens}
        busy={streaming || cartBusy}
        onSave={async (fields) => {
          const response = await fetch("/api/profile", {
            method: "PUT",
            headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
            body: JSON.stringify(fields),
          });
          const data = await response.json() as { user: UserProfile; unverified_allergens: string[]; message?: string };
          if (!response.ok) throw new Error(data.message ?? "Could not save profile.");
          accountVersion.current += 1;
          resetConversation();
          setUser(data.user);
          setUnverifiedAllergens(data.unverified_allergens);
          setCart(null);
          setCartError(null);
          void refreshSideState(token).catch(() => setCartError("Profile saved. Reload to refresh the cart."));
        }}
        onNewChat={resetConversation}
        onLogout={handleLogout}
      />

      <button type="button" className="bg-emerald-700 px-4 py-2 text-sm font-semibold text-white lg:hidden"
        onClick={() => setMobileCart(!mobileCart)}>
        {mobileCart ? "Back to chat" : "Cart and orders · ₹" + (cart?.total ?? 0)}
      </button>
      <main className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 lg:grid-cols-[1fr_360px]">
        <div className={mobileCart ? "hidden lg:block min-h-0" : "min-h-0 min-w-0"}>
        <ChatPanel
          turns={turns}
          streaming={streaming}
          liveTools={liveTools}
          draft={draft}
          orders={orders}
          city={user.city}
          cartBusy={cartBusy}
          llmConfigured={meta?.llm_configured ?? false}
          onSend={(msg) => void handleSendMessage(msg)}
        />
        </div>
        <div className={mobileCart ? "min-h-0" : "hidden min-h-0 lg:block"}>
        <LiveCartPanel
          token={token}
          cart={cart}
          orders={orders}
          activeOrderId={activeOrderId}
          busy={cartBusy || streaming}
          cartError={cartError}
          onUpdateQty={(dishId, qty) => void handleUpdateCartQty(dishId, qty)}
          onPreview={() => void handleDirectPreview()}
          onSelectOrder={(id) => setActiveOrderId(id)}
          onOrderUpdated={handleOrderUpdated}
          onCloseTracker={() => setActiveOrderId(null)}
        />
        </div>
      </main>
    </div>
  );
}
export default App;
