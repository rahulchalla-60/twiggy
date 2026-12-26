# Twiggy Genie

[Try Genie](https://twiggy-d1x1.onrender.com) · [Check service health](https://twiggy-d1x1.onrender.com/health) · [Read the architecture](ARCHITECTURE.md) · [Inspect the evaluation](#evaluation-results)

Twiggy Genie lets you order food through chat or any compatible Model Context Protocol (MCP) client. Both use the same eight tools to browse 3,000 dishes from 120 restaurants across six cities, change a cart and track a simulated delivery.

**The key demo is changing your mind at checkout.** An order preview is tied to the exact cart and delivery address. Change the quantity and the old approval can no longer place that order.

## A three-minute walkthrough

1. **Set a profile.** Sign up with a city, a test address, a diet and any allergens. A non-veg profile permits vegetarian and egg dishes too. Ask for chicken specifically if you want chicken.
2. **Find a meal.** Ask “What can I get for under ₹350 near me?” Inspect the tool trace and choose an available dish. Ask “Add the first one and show me the total.”
3. **Change the cart.** Say “Make it two and show me the updated total.” Compare the quantity and price with the first preview. Delivery is free and prices include tax.
4. **Confirm and track.** Reply “yes” to the latest preview. Above ₹2,000, review the second preview and reply again. Follow the simulated order through delivery.

For a safety check, try a veg profile and request chicken. The service should refuse the addition even if a client supplies the dish ID directly. Unknown allergens are flagged as unverified. The menu cannot establish safety for ingredients it does not label.

## Test the live MCP server

Request a fresh, isolated test account. No signup or model key is required for this endpoint. The public endpoint is available when `EVAL_MODE=true` and allows 60 requests per minute per IP.

```bash
curl -sS https://twiggy-d1x1.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}'
```

Copy the response's `token` into MCP Inspector's authorization settings. Keep it out of URLs, screenshots and committed configuration.

| Inspector setting | Value |
| --- | --- |
| Transport | Streamable HTTP |
| URL | `https://twiggy-d1x1.onrender.com/mcp` |
| Request header | `Authorization: Bearer <token>` |

Connect and select **List Tools**. Use IDs from the responses for each subsequent call.

| Tool | Example arguments | What to inspect |
| --- | --- | --- |
| `search_restaurants` | `{"open_only":true,"max_price":250}` | Matching dishes and blocked counts |
| `get_menu` | `{"restaurant_id":"<restaurant_id>"}` | Choose a permitted dish from an open restaurant |
| `add_to_cart` | `{"dish_id":"<dish_id>","quantity":1}` | Cart line and price |
| `view_cart` | `{}` | Quantity, ETA and total |
| `preview_order` | `{}` | Review the address, total, status and confirmation ID |
| `place_order` | `{"confirmation_id":"<ready_id>"}` | After approval, save the returned order ID |
| `track_order` | `{"order_id":"<order_id>"}` | Current simulated status |
| `cancel_order` | `{"order_id":"<order_id>"}` | Try this early on a separate order to test cancellation |

**Try replaying the same confirmation ID.** The second placement should fail. For a total above ₹2,000, approve the amount first and call `preview_order` with `{"confirm_high_value_for":"<first_id>"}`. Review the new preview before placing. External clients must collect consent themselves. [How Genie enforces consent](ARCHITECTURE.md#approval-and-checkout) explains the distinction.

## Evaluation results

**23 of 25 sample intents passed (92%)** on [the live deployment](https://twiggy-d1x1.onrender.com) on December 26, 2026. The [full report](evals/results/review25.json) covers sample IDs 1–25, one chat turn per case, using the same scorer throughout. All 25 requests completed. Some sample intents repeat a template.

| Metric | Live result |
| --- | --- |
| Feasible requests | 13/15 |
| Infeasible requests | 10/10 |
| Detected constraint violations | 0 |
| Tool sequence violations | 2 |
| Average tool calls per intent | 1.52 |
| Median / p95 latency | 1.972 s / 19.266 s |
| Input / output tokens | 72,731 / 6,283 |
| Estimated total model cost | US$0.014678 |

**Where Genie fell short.** In case 2, Genie reported no match for a Jain lunch despite a feasible option. In case 23, it asked for preferences without calling a tool. Both cases required a search, cart update, fresh preview and confirmation request. Neither reached that point. This single-turn evaluation measures progress to approval. It does not test the user's subsequent confirmation or delivery.

The first 13 cases scored 12/13 and the next 12 scored 11/12. The [older baseline](evals/results/unique13-baseline.json) used a different scorer and is excluded from these figures.

The [feasibility check](evals/feasibility.ts) asks whether the catalog can satisfy each request. The [scorer](evals/scorer.ts) checks tool use for actionable requests and can credit an explanation with an alternative or question when no compliant option exists.

## Run locally

Use Node.js 22, npm and a fresh PostgreSQL 16 database. Run the following Bash commands from the repository root.

```bash
test -f .env || cp .env.example .env
npm ci --prefix server
npm ci --prefix web
```

Set `DATABASE_URL` in the root `.env` to your pooled database connection. Configure `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` for chat. Enable `EVAL_MODE=true` for test tokens and the evaluation scripts.

```bash
npm --prefix server run db:migrate
npm --prefix server run db:seed
npm --prefix web run build
npm --prefix server run build
npm --prefix server start
```

Open [localhost:3000](http://localhost:3000). Express serves the built React app and API together. With the database prepared, Docker users can instead start the app with `docker compose up -d --build --wait`.

### Reproduce the checks

Use a dedicated test database. In a second terminal, run these commands from the repository root. The adversarial suite exercises the service without model calls. The last command makes billable model requests and writes [evaluation reports](evals/results/) relative to `evals/`.

```bash
cd server
npm test
npx tsx ../evals/adversarial.ts --base-url http://localhost:3000
npx tsx ../evals/run.ts --base-url https://twiggy-d1x1.onrender.com --limit 25 --delay-ms 3000 --out results/rerun25.json
```

The last command targets Render to reproduce the published run. For a local evaluation, use http://localhost:3000 instead. For repeated trials, injection ablation and Hinglish cases, add `--repeat 3 --include-ablation --include-hinglish` to the evaluation command.
