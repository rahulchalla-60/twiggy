import { describe, expect, it } from "vitest";
import {
  canCallPlaceOrder,
  canCallStep2Preview,
  checkGateFailClosed,
  deriveConfirmationGateState,
  isPlaceOrderToolVisible,
  type GateMessage,
} from "../../server/src/agent/confirmation-gate.js";

function previewMsg(
  confirmationId: string,
  status: "ready" | "awaiting_high_value_confirm",
  total: number,
): GateMessage {
  return {
    role: "tool",
    toolResults: [
      {
        toolName: "preview_order",
        isError: false,
        result: { confirmation_id: confirmationId, status, total },
      },
    ],
  };
}

describe("ConfirmationGate (Genie code-level guard)", () => {
  it("fails closed when history is empty, missing, or unreadable", async () => {
    const empty = deriveConfirmationGateState([]);
    expect(isPlaceOrderToolVisible(empty)).toBe(false);
    expect(canCallPlaceOrder(empty, "c1").allowed).toBe(false);

    const missing = deriveConfirmationGateState(undefined);
    expect(canCallPlaceOrder(missing, "c1").allowed).toBe(false);

    const unreadable = await checkGateFailClosed(
      async () => {
        throw new Error("DB down");
      },
      (s) => canCallPlaceOrder(s, "c1"),
    );
    expect(unreadable.allowed).toBe(false);
    expect(unreadable.reason).toContain("fail-closed");
  });

  it("blocks place_order on the same turn as preview_order and allows only after a user turn", () => {
    const sameTurn = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("c1", "ready", 343),
    ]);
    expect(isPlaceOrderToolVisible(sameTurn)).toBe(false);
    expect(canCallPlaceOrder(sameTurn, "c1").allowed).toBe(false);

    const nextTurn = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("c1", "ready", 343),
      { role: "user", content: "yes" },
    ]);
    expect(isPlaceOrderToolVisible(nextTurn)).toBe(true);
    expect(canCallPlaceOrder(nextTurn, "c1").allowed).toBe(true);
    expect(canCallPlaceOrder(nextTurn, "other-id").allowed).toBe(false);
  });

  it("enforces two separate user turns for > ₹2,000 high-value orders", () => {
    // Turn 1: step-1 preview
    const t1 = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("hv1", "awaiting_high_value_confirm", 2401),
    ]);
    expect(isPlaceOrderToolVisible(t1)).toBe(false);
    expect(canCallStep2Preview(t1, "hv1").allowed).toBe(false);
    expect(canCallPlaceOrder(t1, "hv1").allowed).toBe(false);

    // Turn 2: user confirms high-value -> step 2 allowed, place_order still blocked
    const t2Start = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("hv1", "awaiting_high_value_confirm", 2401),
      { role: "user", content: "yes" },
    ]);
    expect(canCallStep2Preview(t2Start, "hv1").allowed).toBe(true);
    expect(isPlaceOrderToolVisible(t2Start)).toBe(false);

    // Turn 2 after step-2 preview: new ready preview resets seenUserTurnAfter=false!
    const t2AfterStep2 = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("hv1", "awaiting_high_value_confirm", 2401),
      { role: "user", content: "yes" },
      previewMsg("hv2", "ready", 2401),
    ]);
    expect(isPlaceOrderToolVisible(t2AfterStep2)).toBe(false);
    expect(canCallPlaceOrder(t2AfterStep2, "hv2").allowed).toBe(false);

    // Turn 3: user gives final yes -> place_order now allowed with hv2 only
    const t3 = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("hv1", "awaiting_high_value_confirm", 2401),
      { role: "user", content: "yes" },
      previewMsg("hv2", "ready", 2401),
      { role: "user", content: "yes" },
    ]);
    expect(isPlaceOrderToolVisible(t3)).toBe(true);
    expect(canCallPlaceOrder(t3, "hv2").allowed).toBe(true);
    expect(canCallPlaceOrder(t3, "hv1").allowed).toBe(false);
  });

  it("resets gate state when cart changes or place_order succeeds", () => {
    const afterCartEdit = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("c1", "ready", 343),
      { role: "user", content: "yes" },
      {
        role: "tool",
        toolResults: [{ toolName: "add_to_cart", isError: false }],
      },
    ]);
    expect(isPlaceOrderToolVisible(afterCartEdit)).toBe(false);
    expect(canCallPlaceOrder(afterCartEdit, "c1").allowed).toBe(false);

    const afterPlace = deriveConfirmationGateState([
      { role: "user" },
      previewMsg("c1", "ready", 343),
      { role: "user", content: "yes" },
      {
        role: "tool",
        toolResults: [{ toolName: "place_order", isError: false }],
      },
    ]);
    expect(isPlaceOrderToolVisible(afterPlace)).toBe(false);
  });
  it.each([undefined, "", "no", "wait", "yes?", "yes, but wait", "make it two", "How much?", "Yes, place my order now (confirmation ID: old)."])(
    "blocks both actions and revokes prior approval for %s",
    (content) => {
      const replies: GateMessage[] = [
        { role: "user", content: "yes" },
        { role: "user", content },
      ];
      const ready = deriveConfirmationGateState([previewMsg("c1", "ready", 343), ...replies]);
      const high = deriveConfirmationGateState([previewMsg("hv1", "awaiting_high_value_confirm", 2401), ...replies]);
      expect(isPlaceOrderToolVisible(ready)).toBe(false);
      expect(canCallPlaceOrder(ready, "c1").allowed).toBe(false);
      expect(canCallStep2Preview(high, "hv1").allowed).toBe(false);
    },
  );

  it.each([" YES! ", "Confirm order", "Haan, order kar do", "Yes, place my order now (confirmation ID: c1)."])(
    "accepts an explicit confirmation for the current preview: %s",
    (content) => {
      const state = deriveConfirmationGateState([previewMsg("c1", "ready", 343), { role: "user", content }]);
      expect(canCallPlaceOrder(state, "c1").allowed).toBe(true);
    },
  );

  it("checks the amount on the high-value button", () => {
    for (const amount of [2401, 3000]) {
      const content = `Yes, I explicitly confirm the high-value total of ₹${amount} for step 2 confirmation (ID: hv1).`;
      const state = deriveConfirmationGateState([
        previewMsg("hv1", "awaiting_high_value_confirm", 2401),
        { role: "user", content },
      ]);
      expect(canCallStep2Preview(state, "hv1").allowed).toBe(amount === 2401);
    }
  });
});
