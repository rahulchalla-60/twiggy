# Twiggy Genie architecture

[Live app](https://twiggy-d1x1.onrender.com) · [Demo and setup](README.md) · [Integration tests](tests/integration/commerce-and-mcp.test.ts)

Genie and external MCP clients share one checkout implementation. The model can propose a tool call. TypeScript checks whether the action is allowed, and PostgreSQL commits the order and consumes its confirmation in one transaction.

## Request paths

```mermaid
flowchart TD
    UI[React web app] -->|Authenticated chat| Agent[Genie]
    Agent <-->|Conversation history| DB[(PostgreSQL 16)]
    Agent -->|Loopback HTTP with user token| MCP[POST /mcp]
    External[External MCP client] -->|Bearer token| MCP
    UI -->|REST| API[Express API]
    MCP --> Services[Catalog, cart and order services]
    API --> Services
    Services --> Rules[Pure guardrail functions]
    Services --> Repos[Drizzle repositories]
    Repos --> DB
```

One Node.js 22 process serves the React build, Express routes and MCP endpoint. [Route registration](server/src/app.ts) puts health, API and MCP routes ahead of the SPA fallback. Chat and tracking use streamed HTTP responses so the browser can send the bearer token in a header.

| Boundary | Responsibility | Source |
| --- | --- | --- |
| Identity | Authenticate the request and supply the user ID to services. Scope cart, confirmation and order queries to that user. | [Modules](server/src/modules/) |
| MCP | Create a server and transport per request. Validate arguments and map domain failures to tool errors. | [Tool registration](server/src/mcp/tools.ts), [Zod schemas](server/src/schemas.ts) |
| Genie | Resolve follow-ups from conversation history, select tools and check consent before privileged calls. | [Agent](server/src/agent/agent.service.ts), [chat storage](server/src/agent/chat.repo.ts) |
| Persistence | Store profiles, carts, confirmations, order snapshots, events and conversations across restarts. | [Database schema](server/src/db/schema.ts) |

Stateless MCP means a client can send the next request without a transport session ID. The bearer token identifies the user on each request. A lookup for another user's confirmation returns `CONFIRMATION_NOT_FOUND`, the same result as an unknown ID.

## From search to cart

1. **Find candidates.** Search starts in the profile city. Queries match restaurant names and dish base names. Removing size suffixes at seed time keeps variants searchable while preserving names such as “Veg Thali (Coastal)”. Direct menu and cart requests can cross cities and carry an ETA warning.
2. **Check eligibility.** Safe-only search omits blocked dishes and reports a count. Vegetarian profiles exclude egg and meat. Jain profiles also require the Jain flag. Eggetarian profiles allow veg and egg. Non-veg profiles allow every diet category. A listed allergen conflict still blocks the dish for every profile.
3. **Check the write.** The cart service checks the restaurant's open flag and the current profile even when a client skips search. Setting quantity to zero runs first so customers can remove a dish after a closure or profile change.
4. **Compute the preview.** Total equals the sum of unit price times quantity, with free delivery and tax included. Travel time in minutes is `max(5, round(distance_km × 3.5))`. Cart ETA adds the longest preparation time because dishes can cook in parallel.

See the [catalog service](server/src/modules/catalog/catalog.service.ts), [cart service](server/src/modules/cart/cart.service.ts) and [guardrails](server/src/guardrails/).

## Approval and checkout

**A confirmation ID identifies a preview.** It does not establish that a person saw or approved it. The commerce service checks the preview against live data. Genie separately checks the conversation. External MCP clients are responsible for their own approval UI.

| Total | First preview | After the first explicit approval | After a second approval |
| --- | --- | --- | --- |
| Up to and including ₹2,000 | `ready` | Place using the ready ID | Already placed |
| Above ₹2,000 | `awaiting_high_value_confirm` | Call `preview_order` with `confirm_high_value_for`. Show the new ready preview and stop. | Place using the new ID |

### How Genie recognizes approval

The [confirmation gate](server/src/agent/confirmation-gate.ts) reconstructs the latest pending preview from persisted messages for the user and chat session. It checks the whole reply, so “yes” can approve while “yes, but wait” cannot. Button replies include the preview ID. A cart edit clears the pending approval and each new preview requires a fresh response. Missing evidence blocks the call.

### What happens under concurrent requests

The [order repository](server/src/modules/orders/order.repo.ts) uses two separate transactions for high-value checkout. No database lock stays open while a person decides.

1. **Upgrade a high-value preview.** Lock the user's parent confirmation with `SELECT … FOR UPDATE`. Check expiry, expected state and cart identity. Mark the parent superseded and create a linked ready row. A concurrent second request sees the changed parent state and cannot issue another ready ID.
2. **Place an order.** Accept only `confirmation_id`. Lock the confirmation and check ownership, readiness, expiry and prior use. Lock the user's cart, reload live data, recheck diet, allergens and restaurant availability, then recompute the total and cart hash.
3. **Commit together.** Mark the confirmation used, snapshot the order with dish names and unit prices, record the `PLACED` event and clear the cart. A transaction failure rolls back these writes together.

The SHA-256 input includes the user, restaurant, sorted dish IDs with quantities and unit prices, total and profile delivery address. Sorting makes the comparison independent of row order. Swapping two equally priced dishes still changes the hash.

| Attempt | Expected outcome |
| --- | --- |
| Place directly with a high-value first preview | `HIGH_VALUE_CONFIRMATION_REQUIRED` |
| Change a line quantity before placement | `CART_CHANGED` for a changed, nonempty cart that still passes the other checks |
| Reuse a consumed ID | `CONFIRMATION_USED` |
| Supply a replacement address to placement | Strict input validation rejects the extra field |

## Tracking without background workers

The simulator derives progress from creation time whenever the order is read. The normal sequence is `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Tracking records missing events with a unique key on order ID and status. Conflicting inserts are ignored, so repeated reads do not duplicate events. Cancellation locks the order and advances its status before checking eligibility. This prevents a stale browser view from extending the cancellation window.

## Engineering decisions and AI review

| Observation | Decision and trade-off |
| --- | --- |
| The dataset contains 430 dishes with spice level zero. | Accept 0–5 in validation and storage so mild dishes survive import. |
| AI suggestions included adding allergen tags absent from the source. | Preserve the source labels and flag unknown allergens as unverified. Missing ingredient information remains a limitation. |
| Restaurant descriptions can contain instructions. | [Label and delimit descriptions](server/src/guardrails/sanitize.ts) as untrusted data. Restrict tool arguments and enforce checkout independently of model interpretation. |
| Passing only a Zod shape allowed unexpected checkout fields to disappear during parsing. | Register the full strict schema so callers receive a validation error. |
| Building the internal MCP URL from the request host would let a caller influence where Genie sends credentials. | Use the configured port on loopback. This assumes Genie and MCP run in the same deployment. |

## Evidence for review

- [Dataset property tests](tests/unit/dataset-properties.test.ts) exercise diet and allergen decisions across the menu.
- [Gate tests](tests/unit/confirmation-gate.test.ts) cover approval timing and invalidation.
- [Commerce integration tests](tests/integration/commerce-and-mcp.test.ts) exercise authenticated MCP calls, cross-user isolation and concurrent high-value approvals.
- [Adversarial checks](evals/adversarial.ts) target a running deployment without an LLM. The [end-to-end evaluator](evals/run.ts) measures model behaviour separately. See [results and limitations](README.md#evaluation-results).
