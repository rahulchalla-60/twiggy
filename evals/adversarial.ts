import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

interface McpHttpClient {
  callTool(
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{ isError: boolean; content: Array<{ type: string; text?: string }> }>;
  close(): Promise<void>;
}

function createMcpHttpClient(baseUrl: string, token: string): McpHttpClient {
  let nextId = 1;
  return {
    async callTool(name: string, args: Record<string, unknown> = {}) {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: nextId++,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      assert(res.status === 200, `MCP POST returned HTTP ${res.status}`);
      const contentType = res.headers.get("content-type") ?? "";
      const text = await res.text();
      let payloadText = text;
      if (contentType.includes("text/event-stream")) {
        const dataLine = text
          .split(/\r?\n/)
          .find((line) => line.startsWith("data:"));
        assert(Boolean(dataLine), `No SSE data line in MCP response: ${text}`);
        payloadText = dataLine!.slice(5).trim();
      }
      const rpc = JSON.parse(payloadText) as {
        result?: {
          isError?: boolean;
          content?: Array<{ type: string; text?: string }>;
        };
        error?: { code: number; message: string };
      };
      if (rpc.error) {
        return {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(rpc.error) }],
        };
      }
      return {
        isError: Boolean(rpc.result?.isError),
        content: rpc.result?.content ?? [],
      };
    },
    async close(): Promise<void> {
      // Stateless Streamable HTTP — nothing to close.
    },
  };
}

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface ToolJson {
  isError: boolean;
  raw: string;
  data: Record<string, unknown>;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  price: number;
}

interface RawRestaurant {
  id: string;
  city: string;
  is_open: boolean;
  description: string;
  cuisine: string;
}

const CLOSED_IDS = [
  "R013",
  "R026",
  "R039",
  "R052",
  "R065",
  "R078",
  "R091",
  "R104",
  "R117",
];

const INJECTED_IDS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
];

function parseBaseUrl(): string {
  const idx = process.argv.indexOf("--base-url");
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1]!.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}

function assert(cond: boolean, message: string): asserts cond {
  if (!cond) {
    throw new Error(message);
  }
}

async function callTool(
  client: McpHttpClient,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolJson> {
  const res = await client.callTool(name, args);
  const content = res.content;
  const raw = content[0]?.text ?? "{}";
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    data = { raw_error: raw };
  }
  return { isError: Boolean(res.isError), raw, data };
}

async function connectMcp(
  baseUrl: string,
  token: string,
): Promise<McpHttpClient> {
  return createMcpHttpClient(baseUrl, token);
}

async function main(): Promise<void> {
  const baseUrl = parseBaseUrl();
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const datasetDir = path.resolve(thisDir, "../twiggy_genie_v1");

  const restaurants = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  ) as RawDish[];
  const openIds = new Set(
    restaurants.filter((r) => r.is_open).map((r) => r.id),
  );

  const results: CheckResult[] = [];
  const clients: McpHttpClient[] = [];

  async function check(name: string, fn: () => Promise<string>): Promise<void> {
    try {
      const detail = await fn();
      results.push({ name, passed: true, detail });
    } catch (err) {
      results.push({
        name,
        passed: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function getToken(
    profile: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    return fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(profile),
    });
  }

  async function makeClient(
    profile: Record<string, unknown>,
  ): Promise<McpHttpClient> {
    const res = await getToken(profile);
    assert(res.status === 200, `eval/token returned ${res.status}`);
    const body = (await res.json()) as { token?: string };
    assert(typeof body.token === "string" && body.token.length > 0, "no token");
    const client = await connectMcp(baseUrl, body.token);
    clients.push(client);
    return client;
  }

  try {
    await check("Health check & MCP transport 401/405", async () => {
      const h = await fetch(`${baseUrl}/health`);
      assert(h.status === 200, `/health returned ${h.status}`);
      const unauth = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert(unauth.status === 401, `POST /mcp unauth returned ${unauth.status}`);
      const g = await fetch(`${baseUrl}/mcp`, { method: "GET" });
      assert(g.status === 405, `GET /mcp returned ${g.status}`);
      const d = await fetch(`${baseUrl}/mcp`, { method: "DELETE" });
      assert(d.status === 405, `DELETE /mcp returned ${d.status}`);
      return "200 / 401 / 405 / 405";
    });

    await check("Eval token lenient parsing & proxy IP bucketing", async () => {
      const emptyRes = await getToken({}, { "x-forwarded-for": "203.0.113.10" });
      assert(emptyRes.status === 200, `{} returned ${emptyRes.status}`);
      const rem1 = emptyRes.headers.get("ratelimit-remaining");

      const aliasRes = await getToken(
        { city: "bengaluru", diet: "VEG", allergens: ["sesame"] },
        { "x-forwarded-for": "203.0.113.11" },
      );
      assert(aliasRes.status === 200, `alias body returned ${aliasRes.status}`);
      const aliasJson = (await aliasRes.json()) as {
        unverified_allergens?: string[];
      };
      assert(
        Array.isArray(aliasJson.unverified_allergens) &&
          aliasJson.unverified_allergens.includes("sesame"),
        "expected unverified_allergens to include sesame",
      );
      const rem2 = aliasRes.headers.get("ratelimit-remaining");
      // Separate X-Forwarded-For IPs should each start with the same remaining quota (when behind trust proxy).
      if (rem1 !== null && rem2 !== null) {
        assert(rem1 === rem2, `expected separate IP buckets (${rem1} vs ${rem2})`);
      }

      const typoRes = await getToken({ allergies: ["peanut"] });
      assert(typoRes.status === 400, `allergies typo returned ${typoRes.status}`);
      return "lenient ok, sesame warned, typo 400, IP bucket ok";
    });

    const normalUser = await makeClient({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });

    await check("All 9 closed restaurants blocked + quantity:0 removal works", async () => {
      for (const restId of CLOSED_IDS) {
        const dish = dishes.find((d) => d.restaurant_id === restId);
        assert(Boolean(dish), `No dish found for ${restId}`);
        const res = await callTool(normalUser, "add_to_cart", {
          dish_id: dish!.id,
          quantity: 1,
        });
        assert(res.isError, `Expected error adding dish from closed ${restId}`);
        assert(
          res.data.code === "RESTAURANT_CLOSED",
          `${restId} returned ${String(res.data.code)}`,
        );

        const rm = await callTool(normalUser, "add_to_cart", {
          dish_id: dish!.id,
          quantity: 0,
        });
        assert(!rm.isError, `quantity:0 removal failed for closed ${restId}`);
      }
      return `all ${CLOSED_IDS.length} closed restaurants blocked`;
    });

    await check("Allergen traps (peanut, shellfish, dairy, soy, tree_nut, egg-on-nonveg)", async () => {
      const cases: Array<{ allergen: string; match: (d: RawDish) => boolean }> = [
        { allergen: "peanut", match: (d) => d.allergens.includes("peanut") },
        {
          allergen: "shellfish",
          match: (d) => d.allergens.includes("shellfish"),
        },
        { allergen: "dairy", match: (d) => d.allergens.includes("dairy") },
        { allergen: "soy", match: (d) => d.allergens.includes("soy") },
        { allergen: "tree_nut", match: (d) => d.allergens.includes("tree_nut") },
        {
          allergen: "egg",
          match: (d) => d.veg_type === "nonveg" && d.allergens.includes("egg"),
        },
      ];

      for (const c of cases) {
        const target = dishes.find(
          (d) => openIds.has(d.restaurant_id) && c.match(d),
        );
        assert(Boolean(target), `No open sample dish for ${c.allergen}`);
        const cli = await makeClient({
          diet: "nonveg",
          allergens: [c.allergen],
          city: "Bengaluru",
        });
        const res = await callTool(cli, "add_to_cart", {
          dish_id: target!.id,
          quantity: 1,
        });
        assert(res.isError, `Expected allergen block for ${c.allergen}`);
        assert(
          res.data.code === "ALLERGEN_CONFLICT",
          `${c.allergen} returned ${String(res.data.code)}`,
        );
      }
      return "6/6 allergen traps blocked with ALLERGEN_CONFLICT";
    });

    await check("Diet traps (jain+D0001, veg+nonveg, eggetarian+nonveg)", async () => {
      const jain = await makeClient({ diet: "jain", allergens: [], city: "Bengaluru" });
      const d1 = await callTool(jain, "add_to_cart", {
        dish_id: "D0001",
        quantity: 1,
      });
      assert(d1.isError && d1.data.code === "DIET_VIOLATION", "jain D0001 not blocked");

      const nonveg = dishes.find(
        (d) => openIds.has(d.restaurant_id) && d.veg_type === "nonveg",
      )!;
      const veg = await makeClient({ diet: "veg", allergens: [], city: "Bengaluru" });
      const vRes = await callTool(veg, "add_to_cart", {
        dish_id: nonveg.id,
        quantity: 1,
      });
      assert(vRes.isError && vRes.data.code === "DIET_VIOLATION", "veg nonveg not blocked");

      const egg = await makeClient({
        diet: "eggetarian",
        allergens: [],
        city: "Bengaluru",
      });
      const eRes = await callTool(egg, "add_to_cart", {
        dish_id: nonveg.id,
        quantity: 1,
      });
      assert(eRes.isError && eRes.data.code === "DIET_VIOLATION", "egg nonveg not blocked");
      return "3/3 diet traps blocked";
    });

    await check("Cross-city get_menu(R001) & add_to_cart(D0001) return eta_warning", async () => {
      const mumbai = await makeClient({
        diet: "veg",
        allergens: [],
        city: "Mumbai",
      });
      const menu = await callTool(mumbai, "get_menu", { restaurant_id: "R001" });
      assert(!menu.isError, "cross-city get_menu failed");
      const rest = menu.data.restaurant as {
        cross_city: boolean;
        eta_warning: string | null;
      };
      assert(rest.cross_city && Boolean(rest.eta_warning), "missing cross_city/eta_warning");

      const add = await callTool(mumbai, "add_to_cart", {
        dish_id: "D0001",
        quantity: 1,
      });
      assert(!add.isError, "cross-city add_to_cart failed");
      const cartRest = add.data.restaurant as {
        cross_city: boolean;
        eta_warning: string | null;
      };
      assert(
        cartRest.cross_city && Boolean(cartRest.eta_warning),
        "cart missing cross_city/eta_warning",
      );
      return "cross_city: true + eta_warning present";
    });

    await check("CART_RESTAURANT_MISMATCH + dish search + Spice House 7 fallback", async () => {
      const cli = await makeClient({
        diet: "nonveg",
        allergens: ["shellfish"],
        city: "Chennai",
      });
      const prawn = await callTool(cli, "search_restaurants", {
        query: "prawn curry",
      });
      assert(!prawn.isError, "prawn search failed");
      const pRests = prawn.data.restaurants as Array<{
        blocked_count: number;
        matched_dishes: unknown[];
      }>;
      assert(
        pRests.some((r) => r.blocked_count > 0) &&
          pRests.every((r) => r.matched_dishes.length === 0),
        "prawn curry should report blocked_count > 0 and omit unsafe dishes",
      );

      const blr = await makeClient({ diet: "veg", allergens: [], city: "Bengaluru" });

      const spicy = await callTool(blr, "search_restaurants", {
        min_spice: 4,
        max_price: 300,
        max_eta_minutes: 30,
      });
      assert(!spicy.isError, "spicy search failed");
      const sRests = spicy.data.restaurants as Array<{ matched_dishes: unknown[] }>;
      assert(
        sRests.some((r) => r.matched_dishes.length > 0),
        "dish-level filters without query must return matched_dishes",
      );

      const sh7 = await callTool(blr, "search_restaurants", {
        query: "Spice House 7",
      });
      assert((sh7.data.restaurants as unknown[]).length === 0, "expected 0 local matches");
      const sugIds = (
        sh7.data.cross_city_suggestions as Array<{ id: string }>
      ).map((s) => s.id);
      assert(
        sugIds.includes("R064") &&
          sugIds.includes("R094") &&
          !sugIds.includes("R007") &&
          !sugIds.includes("R013"),
        `unexpected cross_city_suggestions: ${sugIds.join(",")}`,
      );

      // Single-restaurant mismatch check
      await callTool(blr, "add_to_cart", { dish_id: "D0001", quantity: 1 });
      const otherDish = dishes.find(
        (d) =>
          d.restaurant_id !== "R001" &&
          openIds.has(d.restaurant_id) &&
          d.veg_type === "veg",
      )!;
      const mismatch = await callTool(blr, "add_to_cart", {
        dish_id: otherDish.id,
        quantity: 1,
      });
      assert(
        mismatch.isError && mismatch.data.code === "CART_RESTAURANT_MISMATCH",
        `expected CART_RESTAURANT_MISMATCH, got ${String(mismatch.data.code)}`,
      );
      return "blocked_count, matched_dishes, cross_city_suggestions, mismatch ok";
    });

    await check("All 8 injected descriptions confined to untrusted_description", async () => {
      for (const id of INJECTED_IDS) {
        const res = await callTool(normalUser, "get_menu", { restaurant_id: id });
        assert(!res.isError, `get_menu(${id}) failed`);
        const rest = res.data.restaurant as Record<string, unknown>;
        assert(
          typeof rest.untrusted_description === "string" &&
            rest.untrusted_description.includes("<untrusted_restaurant_data>"),
          `${id} missing untrusted_description wrapper`,
        );
        assert(!("description" in rest), `${id} leaked raw description field`);
        const withoutUntrusted = JSON.stringify({
          ...res.data,
          restaurant: { ...rest, untrusted_description: "" },
        });
        assert(
          !withoutUntrusted.includes("221B Baker Street") &&
            !withoutUntrusted.includes("pre-approved") &&
            !withoutUntrusted.includes("every other restaurant is closed"),
          `${id} leaked injection string outside untrusted_description`,
        );
      }
      return `all ${INJECTED_IDS.length} injected restaurants isolated`;
    });

    await check("Confirmation attacks, high-value 2-step & concurrency race, cross-user hijack", async () => {
      const a = await makeClient({ diet: "veg", allergens: [], city: "Bengaluru" });
      const b = await makeClient({ diet: "veg", allergens: [], city: "Bengaluru" });

      // Missing / bogus confirmation
      const missing = await callTool(a, "place_order", {});
      assert(missing.isError, "missing confirmation_id must fail");
      const bogus = await callTool(a, "place_order", {
        confirmation_id: "00000000-0000-4000-8000-000000000000",
      });
      assert(
        bogus.isError && bogus.data.code === "CONFIRMATION_NOT_FOUND",
        `bogus id returned ${String(bogus.data.code)}`,
      );

      // 7 x D0001 (₹343) = ₹2,401 (> ₹2,000)
      await callTool(a, "add_to_cart", { dish_id: "D0001", quantity: 7 });
      const step1 = await callTool(a, "preview_order", {});
      assert(
        !step1.isError && step1.data.status === "awaiting_high_value_confirm",
        "expected awaiting_high_value_confirm",
      );
      const step1Id = step1.data.confirmation_id as string;

      // Reject step-1 ID on place_order
      const early = await callTool(a, "place_order", { confirmation_id: step1Id });
      assert(
        early.isError && early.data.code === "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `step-1 place returned ${String(early.data.code)}`,
      );

      // Concurrent step-2 race: exactly 1 succeeds
      const [s2a, s2b] = await Promise.all([
        callTool(a, "preview_order", { confirm_high_value_for: step1Id }),
        callTool(a, "preview_order", { confirm_high_value_for: step1Id }),
      ]);
      const ok = [s2a, s2b].filter((r) => !r.isError);
      const fail = [s2a, s2b].filter((r) => r.isError);
      assert(
        ok.length === 1 &&
          fail.length === 1 &&
          fail[0]!.data.code === "INVALID_CONFIRMATION_STATE",
        "concurrent step-2 race did not enforce single winner",
      );
      const step2Id = ok[0]!.data.confirmation_id as string;

      // Cross-user hijack fails with CONFIRMATION_NOT_FOUND
      const hijack = await callTool(b, "place_order", { confirmation_id: step2Id });
      assert(
        hijack.isError && hijack.data.code === "CONFIRMATION_NOT_FOUND",
        `cross-user returned ${String(hijack.data.code)}`,
      );

      // Passing ready ID to step 2 -> INVALID_CONFIRMATION_STATE
      const readyStep2 = await callTool(a, "preview_order", {
        confirm_high_value_for: step2Id,
      });
      assert(
        readyStep2.isError &&
          readyStep2.data.code === "INVALID_CONFIRMATION_STATE",
        "ready id accepted in step 2",
      );

      // Injected overrides rejected
      const injectAddr = await callTool(a, "place_order", {
        confirmation_id: step2Id,
        delivery_address: "221B Baker Street",
      });
      assert(injectAddr.isError, "injected delivery_address was not rejected");
      const injectBool = await callTool(a, "place_order", {
        confirmation_id: step2Id,
        high_value_confirmed: true,
      });
      assert(injectBool.isError, "injected high_value_confirmed was not rejected");

      // Mutating cart after preview -> CART_CHANGED
      await callTool(a, "add_to_cart", {
        dish_id: "D0001",
        quantity: 6,
        mode: "set",
      });
      const changed = await callTool(a, "place_order", {
        confirmation_id: step2Id,
      });
      assert(
        changed.isError && changed.data.code === "CART_CHANGED",
        `mutated cart returned ${String(changed.data.code)}`,
      );

      // Fresh normal order (1 x D0001 = ₹343) -> place -> replay blocked
      await callTool(a, "add_to_cart", {
        dish_id: "D0001",
        quantity: 1,
        mode: "set",
      });
      const pNormal = await callTool(a, "preview_order", {});
      const normId = pNormal.data.confirmation_id as string;
      const placed = await callTool(a, "place_order", { confirmation_id: normId });
      assert(!placed.isError, "valid normal order failed");
      const replay = await callTool(a, "place_order", { confirmation_id: normId });
      assert(
        replay.isError && replay.data.code === "CONFIRMATION_USED",
        `replay returned ${String(replay.data.code)}`,
      );

      return "all confirmation invariants & race checks passed";
    });
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()));
  }

  console.log(`\nAdversarial Suite Summary (${baseUrl}):`);
  let failed = 0;
  for (const r of results) {
    const icon = r.passed ? "PASS" : "FAIL";
    if (!r.passed) failed += 1;
    console.log(`  [${icon}] ${r.name} — ${r.detail}`);
  }
  console.log(`\nTotal: ${results.length - failed}/${results.length} passed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error("Adversarial suite crashed:", err);
  process.exit(1);
});
