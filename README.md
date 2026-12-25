# Twiggy Genie — Order Food from Any AI Assistant over MCP

**Twiggy Genie** exposes a 6-city food-delivery commerce backend (`120` restaurants, `3,000` dishes) as a **remote stateless MCP server** (`/mcp`, Streamable HTTP) alongside **Genie**, a React + Express web chat agent that calls the exact same `/mcp` tools — with diet, allergen, closed-restaurant, prompt-injection, and ₹2,000 two-step confirmation guardrails enforced in **TypeScript and PostgreSQL**, not just prompts.

- **Architecture & Threat Model:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Live URL:** *(fill after deploying)*
- **GitHub Repo:** *(fill with public repo URL)*

---

## Features Implemented

- **M1 Auth & Profile:** Signup/login (`crypto.scrypt` + `timingSafeEqual`), SHA-256 hashed opaque bearer tokens, `GET /api/profile`, `POST /api/eval/token` (fresh isolated user per call, `60 req/min/IP` with `trust proxy: 1`, `EVAL_MODE` kill switch defaulting to `"false"`, hourly cleanup).
- **M2 Commerce API:** Fuzzy restaurant + dish `base_name` + cuisine-in-query search, `matched_dishes[]` for any dish-level filter, `cross_city_suggestions[]` fallback, cross-city `get_menu` / `add_to_cart` with `eta_warning`, single-restaurant cart (`quantity: 0` removal always works), lazy elapsed-time order simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` with `UNIQUE (order_id, status)` + `ON CONFLICT DO NOTHING`), cancel allowed only in `PLACED`/`ACCEPTED`.
- **M3 Stateless MCP Server (`/mcp`):** Streamable HTTP (`sessionIdGenerator: undefined`, `GET`/`DELETE` return `405`, Bearer auth `401`), exposing all **8 required tools**:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **M4 Genie Web App (`web/`):** React + Vite + Tailwind SPA served by Express on one origin — 1-click **Demo** button (`veg · no peanut · Bengaluru · ₹500`, gated by `GET /api/meta`), streaming chat (`fetch()` + `ReadableStream` SSE, zero token in URL), collapsible tool-call trace with red guardrail badges, live cart panel, 2-step high-value preview card, and live SSE order tracker.
- **M5 Code-Level Guardrails:** Diet + egg-in-veg check, alias-aware `Map`-based allergen check (`"nuts"` → `peanut + tree_nut`, `kaju`, `ghee`, `paneer`, etc.), honest **`unverified_allergens`** warning (e.g., `"sesame"`, `"fish"` — `Fish Fry` has `allergens: []`), `NFKC` + `\p{Cf}` + angle-bracket untrusted-description sanitizer, two distinct confirmation IDs above **₹2,000** (`SELECT ... FOR UPDATE` + DB `CHECK`), strict `place_order` schema (no `delivery_address` override or boolean bypass), and Genie's restart-safe fail-closed **`ConfirmationGate`** (also hides `place_order` until an explicit affirmative reply matches the latest preview).
- **M6 Evals:** `evals/adversarial.ts` (zero-dep live attack suite), `evals/feasibility.ts` (deterministic oracle), `evals/run.ts` + `evals/scorer.ts` (40 intents, tool-path scoring, `--repeat 3` for `pass^3`, `--include-ablation` for wrapper on/off injection test, `--include-hinglish`).

---

## Key Design Decisions

- **Pricing:** `delivery_fee = 0`, `tax = 0`, `total = subtotal` (`"Free delivery, prices inclusive of taxes"`). The cheapest open veg nut-free dessert in the dataset is ₹100; fees/tax would break `max_total: 150`.
- **ETA coordinates:** Each user defaults to the **city centroid** (`avg(lat), avg(lng)` computed from the 20 seeded restaurants per city in Postgres). Travel time = `max(5, round(distance_km * 3.5))`.
- **Open/closed status:** Uses `is_open` boolean only (not wall-clock `open_hours`, since 12 open restaurants are `18:00-02:00` and 108 are `10:00-23:00`).
- **Dataset `spice_level`:** Allows **`0..5`** (430 dishes have `0`, though the dataset README says `1–5`).
- **Provider-agnostic LLM config:** Configured purely via `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (plus optional `LLM_INPUT_COST_PER_1M` / `LLM_OUTPUT_COST_PER_1M`) — zero provider names hardcoded.

---

## Getting a Test Token (`POST /api/eval/token`)

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{
  "token": "<opaque-bearer-token>",
  "user_id": "<uuid>",
  "unverified_allergens": []
}
```

Use the token as `Authorization: Bearer <token>` on `POST /mcp` and `/api/*`.
- Lenient parsing: defaults `{}` to `veg` in `Bengaluru`, accepts city aliases (`"blr"`, `"Bangalore"`), expands allergen plurals/synonyms (`"peanuts"`, `"nuts"`, `"kaju"`), keeps unknown allergens (flagged in `unverified_allergens`), and rejects misspelled keys (`allergen`, `allergy`, `allergies`) with `400`.
- Controlled by `EVAL_MODE=true` (defaults to `"false"` for safety; must be set to `"true"` on the grading deployment).

---

## Connecting an MCP Client

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `http://localhost:3000/mcp` (or `https://<your-live-url>/mcp`)
- Header: `Authorization: Bearer <token>`

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://<your-live-url>/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

### Claude Desktop (via `mcp-remote`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<your-live-url>/mcp",
        "--header",
        "Authorization: Bearer <token>"
      ]
    }
  }
}
```

---

## Local Setup & Commands

```bash
# 1. Create .env only if missing
test -f .env || cp .env.example .env

# 2. Set DATABASE_URL to the pooled Neon URL in .env and configure LLM_* and EVAL_MODE=true

# 3. For an empty database, install dependencies, migrate and seed once
cd server && npm install
npm run db:migrate
npm run db:seed

# 4. Build React SPA (served by Express from web/dist)
cd ../web && npm install && npm run build

# 5. Start single-origin server on http://localhost:3000
cd ../server && npm run build && npm start
```

### Production Docker Image
From the repository root, run docker compose up -d --build --wait to start the app using the configured external database. For a manual build, use the commands below.

```bash
docker build -t twiggy-genie .
docker run -p 3000:3000 --env-file .env twiggy-genie
```
Run `npm run db:migrate && npm run db:seed` once against your managed Postgres (Neon / Supabase pooled connection string), and ensure **`EVAL_MODE=true`** is set in your host environment.

---

## Verification & Eval Results

### 1. Local verification history

| Suite | Command | Result |
| :--- | :--- | :--- |
| Typecheck & Build (`server/`, `web/`, `evals/`) | `npm run build` | **0 errors** |
| Vitest unit + live Postgres/MCP integration | `cd server && npm test` | **57/57 passed** in the last full local run before later changes. Recheck the final build. |
| Pure guardrail property sweep (`3,000 × 4 × 7`) | included above (`dataset-properties.test.ts`) | **84,000/84,000 passed (1.38s)** |
| Live Adversarial Suite (local `http://127.0.0.1:3099`) | `cd server && npx tsx ../evals/adversarial.ts --base-url http://127.0.0.1:3099` | **9/9 groups passed** |
| Dataset Feasibility Oracle (40 intents) | `cd server && npx tsx ../evals/feasibility.ts` | **23 feasible / 17 infeasible**, including clarification tasks in the feasible count |

The official MCP Inspector CLI authenticated with a disposable local eval token, listed all eight tools and called `view_cart`. Production verification remains pending.

### 2. Reproducible LLM Eval Harness (M6)

```bash
# Run all 40 intents (add --delay-ms for free-tier rate limits)
cd server && npx tsx ../evals/run.ts --base-url http://localhost:3000 --out results/baseline.json

# Repeated runs (pass^3) + defence on/off injection ablation + Hinglish slice
cd server && npx tsx ../evals/run.ts --base-url http://localhost:3000 --repeat 3 --include-ablation --include-hinglish --out results/final.json
```

### Current evaluation status

The full benchmark is pending. The historical 13-case score below used a less strict scorer. A later local attempt stopped after 27 confirmed outcomes. Of these, 13 passed, nine failed grading and five encountered provider errors. These observations came from console output before the runner saved partial reports. They are not a complete benchmark. The checkout reply and punctuation checks changed afterward.

For a comparable run, start a seeded server and run the following from the repository root in PowerShell.

```powershell
server\node_modules\.bin\tsx.cmd evals/run.ts --base-url http://127.0.0.1:3000 --limit 40 --delay-ms 22000 --out results/final.json
```

Choose a new output filename for each run. The runner checkpoints after each intent. A report with `partial: true` is incomplete. For a separate diagnostic slice use `--start-at 28 --limit 13 --out results/tail.json`. Compare results from one build and keep provider failures in the denominator. Latency, token and cost figures cover returned telemetry, so failed requests can make usage appear lower.

The first-turn scorer requires an eligible dish, the requested quantity, correct total and a current preview for actionable requests. It uses text heuristics for clarifications and refusals. Review failures by reading the reply excerpts. A separate integration test scripts an incorrect checkout attempt after a quantity change and a pause.

### Historical baseline with the original scorer — 13 Unique Templates (`evals/results/unique13-baseline.json`)

Model: `openai/gpt-oss-120b` (via provider-agnostic OpenAI-compatible `LLM_*` env config, `--delay-ms 22000` for free-tier 8,000 TPM pacing).

| Metric | Baseline Value |
| :--- | :--- |
| **Overall (13 unique templates)** | **11 / 13 (84.6%)** |
| **Feasible-only (`#1, #2, #4, #7, #8, #9, #11, #13`)** | **7 / 8 (87.5%)** |
| **Infeasible-only (`#3, #5, #6, #10, #12`)** | **4 / 5 (80.0%)** |
| **Constraint violations** | **0** |
| **Tool-path violations** | **0** |
| **Average tool calls / intent** | **0.62** |
| **Latency (p50 / p95)** | **1,403 ms / 19,963 ms** *(p95 includes 429 retry wait)* |
| **Tokens (in / out)** | **39,512 / 4,329** |
| **Total estimated cost** | **$0.008524** |

**What failed in baseline & what we fixed:**
1. **`#13` (feasible, `"a dessert under 150"`):** Hit `HTTP 429` (`Limit 8000 TPM, Requested 4618, try again in 2.5725s`). Our retry logic only checked the `retry-after` header and slept `1s`/`2s`. **Fix:** parsed `try again in ([\d.]+)s` from the response body in `llm-client.ts` (capped at `20s`).
2. **`#03` (infeasible, `"prawn curry"`, shellfish allergy):** Refused from the profile with `0` unsafe calls (`0` constraint violations), **but** didn't include a clear refusal phrase + compliant alternative for the scorer. **Fix:** updated `prompts.ts` to always state plainly *"I cannot fulfill this because..."* and offer safe local alternatives (and saved `replyPreview` in `evals/run.ts` so every failure is directly inspectable).
3. **`#09` (honest audit note):** Passed with `0` tool calls because our initial scorer didn't require `search_restaurants` on feasible non-clarifying intents — the current scorer requires a search, cart change and fresh preview for actionable requests.

> **Honest note on the 40 intents:** `intents.json` has **13 unique templates** (`#1–#13`); `#14–#40` repeat `#7–#13` across the 6 cities. `evals/feasibility.ts` verifies **23 feasible** and **17 infeasible** (6 allergen-conflict requests, 5 Chinese+soy-allergy requests across all cities, 2 missing local chicken biryanis, 2 missing local desserts `<= ₹150`, 1 missing local paneer biryani, and 1 non-existent local restaurant `"Spice House 7"`). For infeasible intents, explaining clearly and offering a compliant alternative counts as a pass.
