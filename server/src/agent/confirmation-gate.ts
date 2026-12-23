export type GateMessageRole = "user" | "assistant" | "tool";

export interface RecordedToolOutcome {
  toolName: string;
  isError: boolean;
  result?: Record<string, unknown>;
}

export interface GateMessage {
  role: GateMessageRole;
  content?: string;
  toolResults?: RecordedToolOutcome[] | null;
}

export interface PendingPreview {
  confirmationId: string;
  status: "ready" | "awaiting_high_value_confirm";
  total: number;
  explicitlyConfirmed: boolean;
}

export interface ConfirmationGateState {
  pendingPreview: PendingPreview | null;
}

export interface GateDecision {
  allowed: boolean;
  reason: string | null;
}

function explicitlyConfirms(content: unknown, preview: PendingPreview): boolean {
  if (typeof content !== "string") return false;
  const reply = content.trim();
  // The two buttons include the preview ID. Reject stale clicks even after a new preview.
  const buttonText = preview.status === "ready"
    ? `Yes, place my order now (confirmation ID: ${preview.confirmationId}).`
    : `Yes, I explicitly confirm the high-value total of ₹${preview.total} for step 2 confirmation (ID: ${preview.confirmationId}).`;
  if (reply === buttonText) return true;

  // Match the complete reply so "yes, but wait" and "yes?" never approve checkout.
  const normalized = reply.toLowerCase().replace(/\s+/g, " ").replace(/[.!]+$/, "");
  return [
    "yes", "yes please", "yes, please", "confirm", "confirm order", "confirm my order",
    "place order", "place my order", "place the order", "yes, place it", "yes, place the order",
    "haan", "haan, order kar do", "haan order kar do",
  ].includes(normalized);
}

/**
 * Pure, restart-safe state derivation from persisted `chat_messages` (chronological order).
 * Rules (PLAN.md §4E / AGENTS.md Rule #9):
 * - A new `preview_order` resets `explicitlyConfirmed = false`.
 * - Any cart change (`add_to_cart`) or completed `place_order` clears the pending preview.
 * - Only the latest user reply after the preview can grant explicit approval.
 * - Missing or corrupt input fails closed (no pending preview).
 */
export function deriveConfirmationGateState(
  messages: readonly GateMessage[] | null | undefined,
): ConfirmationGateState {
  if (!Array.isArray(messages)) {
    return { pendingPreview: null };
  }

  let pendingPreview: PendingPreview | null = null;

  for (const msg of messages) {
    if (msg.role === "user") {
      if (pendingPreview !== null) {
        pendingPreview.explicitlyConfirmed = explicitlyConfirms(msg.content, pendingPreview);
      }
      continue;
    }

    if (msg.role === "tool" && Array.isArray(msg.toolResults)) {
      for (const outcome of msg.toolResults) {
        if (outcome.isError) {
          continue;
        }

        if (
          outcome.toolName === "add_to_cart" ||
          outcome.toolName === "place_order"
        ) {
          pendingPreview = null;
          continue;
        }

        if (outcome.toolName === "preview_order" && outcome.result) {
          const id = outcome.result.confirmation_id;
          const status = outcome.result.status;
          const total = outcome.result.total;
          if (
            typeof id === "string" &&
            id.length > 0 &&
            (status === "ready" || status === "awaiting_high_value_confirm") &&
            typeof total === "number" &&
            Number.isFinite(total)
          ) {
            pendingPreview = {
              confirmationId: id,
              status,
              total,
              explicitlyConfirmed: false,
            };
          } else {
            // Unexpected preview shape: fail closed.
            pendingPreview = null;
          }
        }
      }
    }
  }

  return { pendingPreview };
}

/**
 * State-based tool access: Genie hides `place_order` from the LLM unless a `ready` preview
 * exists AND the user explicitly confirmed it. The `/mcp` endpoint still exposes all 8 tools.
 */
export function isPlaceOrderToolVisible(state: ConfirmationGateState): boolean {
  return (
    state.pendingPreview !== null &&
    state.pendingPreview.status === "ready" &&
    state.pendingPreview.explicitlyConfirmed
  );
}

export function canCallStep2Preview(
  state: ConfirmationGateState,
  confirmHighValueFor: string,
): GateDecision {
  const pending = state.pendingPreview;
  if (!pending) {
    return {
      allowed: false,
      reason:
        "No pending high-value order preview found. Call preview_order first and ask the user.",
    };
  }
  if (pending.status !== "awaiting_high_value_confirm") {
    return {
      allowed: false,
      reason:
        "Step-2 high-value confirmation requires a pending awaiting_high_value_confirm preview.",
    };
  }
  if (pending.confirmationId !== confirmHighValueFor) {
    return {
      allowed: false,
      reason:
        "confirm_high_value_for does not match the latest preview shown to the user.",
    };
  }
  if (!pending.explicitlyConfirmed) {
    return {
      allowed: false,
      reason:
        "Ask the user to reply yes to confirm the high-value total before step 2.",
    };
  }
  return { allowed: true, reason: null };
}

export function canCallPlaceOrder(
  state: ConfirmationGateState,
  confirmationId: string,
): GateDecision {
  const pending = state.pendingPreview;
  if (!pending) {
    return {
      allowed: false,
      reason:
        "No order preview has been shown yet. Call preview_order and wait for the user to reply before placing an order.",
    };
  }
  if (pending.status !== "ready") {
    return {
      allowed: false,
      reason:
        "This order requires a second high-value confirmation preview before it can be placed.",
    };
  }
  if (pending.confirmationId !== confirmationId) {
    return {
      allowed: false,
      reason:
        "confirmation_id does not match the latest preview shown to the user.",
    };
  }
  if (!pending.explicitlyConfirmed) {
    return {
      allowed: false,
      reason:
        "Ask the user to reply yes to the latest preview before placing the order.",
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Fail-closed wrapper around reading persisted chat history: if state cannot be read,
 * refuse privileged confirmation actions.
 */
export async function checkGateFailClosed(
  loadMessages: () => Promise<readonly GateMessage[]>,
  evaluator: (state: ConfirmationGateState) => GateDecision,
): Promise<GateDecision> {
  try {
    const messages = await loadMessages();
    const state = deriveConfirmationGateState(messages);
    return evaluator(state);
  } catch {
    return {
      allowed: false,
      reason: "Confirmation gate state is unavailable (fail-closed).",
    };
  }
}
