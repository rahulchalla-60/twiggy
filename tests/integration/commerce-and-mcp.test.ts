import { randomUUID } from "node:crypto";
import { createAgentService } from "../../server/src/agent/agent.service.js";
import { createChatRepository } from "../../server/src/agent/chat.repo.js";
import type { LlmClient, LlmToolCall } from "../../server/src/agent/llm-client.js";
import { createAuthRepository } from "../../server/src/modules/auth/auth.repo.js";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../server/src/app.js";
import { loadConfig } from "../../server/src/config.js";
import { createDb, type DbHandle } from "../../server/src/db/client.js";
import { carts, dishes, users } from "../../server/src/db/schema.js";

interface ToolJsonResult {
  isError: boolean;
  data: Record<string, unknown>;
}

async function callToolJson(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolJsonResult> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content[0]?.text ?? "{}";
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { raw_error: text };
  }
  return {
    isError: Boolean(result.isError),
    data,
  };
}

async function createMcpClient(baseUrl: string, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

describe("Commerce API + Stateless MCP end-to-end", () => {
  let dbHandle: DbHandle;
  let server: http.Server;
  let baseUrl: string;
  const createdUserIds: string[] = [];

  async function issueToken(profile: Record<string, unknown>): Promise<{
    token: string;
    user_id: string;
  }> {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { token: string; user_id: string };
    createdUserIds.push(json.user_id);
    return json;
  }

  beforeAll(async () => {
    const config = {
      ...loadConfig(),
      EVAL_MODE: true,
      CONFIRM_TTL_MS: 60_000,
      SIM_ACCEPTED_MS: 500,
      SIM_PREPARING_MS: 1000,
      SIM_OUT_FOR_DELIVERY_MS: 2000,
      SIM_DELIVERED_MS: 3000,
    };
    dbHandle = createDb(config.DATABASE_URL);
    const app = createApp({ db: dbHandle.db, config });
    server = http.createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await dbHandle.db.delete(users).where(eq(users.id, userId));
    }
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    await dbHandle.close();
  });

  it.each([
    { city: "Mumbai", message: "get me a light jain lunch", allergens: [] },
    { city: "Pune", message: "jain food, gluten free", allergens: ["gluten"] },
  ])("previews a dietary meal in $city without model guesses", async ({ city, message, allergens }) => {
    const account = await issueToken({ city, diet: "jain", allergens });
    const [row] = await dbHandle.db.select({ email: users.email }).from(users)
      .where(eq(users.id, account.user_id));
    const user = await createAuthRepository(dbHandle.db).findUserByEmail(row!.email);
    if (!user) throw new Error("Missing dietary test profile");
    const agent = createAgentService(createChatRepository(dbHandle.db), {
      model: "unused", inputCostPer1M: 0, outputCostPer1M: 0,
      async complete() { throw new Error("A structured meal request should not require a model"); },
    });
    const result = await agent.runTurn({
      baseUrl, bearerToken: account.token, sessionId: randomUUID(), user, message,
    });
    const calls = result.telemetry.tool_calls;
    expect(calls).toMatchObject([
      { tool: "view_cart", is_error: false },
      { tool: "search_restaurants", is_error: false, args: { city, jain_only: true, safe_only: true } },
      { tool: "add_to_cart", is_error: false, args: { quantity: 1 } },
      { tool: "preview_order", is_error: false },
    ]);
    expect(calls[1]!.args).not.toHaveProperty("query");
    const [dish] = await dbHandle.db.select().from(dishes)
      .where(eq(dishes.id, String(calls[2]!.args.dish_id)));
    expect(dish).toMatchObject({ vegType: "veg", jainFriendly: true });
    for (const allergen of allergens) expect(dish!.allergens).not.toContain(allergen);
    if (message.includes("light")) expect(dish!.name).not.toMatch(/\((Large|Special|Combo)\)$/i);
    expect(result.reply).toContain("Reply yes");
  });

  it("keeps scaled heat and fresh meat choices across catalog pages", async () => {
    const account = await issueToken({ city: "Hyderabad", diet: "nonveg", budget: 1000 });
    const [row] = await dbHandle.db.select({ email: users.email }).from(users)
      .where(eq(users.id, account.user_id));
    const user = await createAuthRepository(dbHandle.db).findUserByEmail(row!.email);
    if (!user) throw new Error("Missing test profile");
    const sessionId = randomUUID();
    const pages: [string, string, string, number, number, number, string, number][][] = [];
    let query = "biriyani";
    const menus: typeof pages = [];
    const model: LlmClient = {
      model: "scripted", inputCostPer1M: 0, outputCostPer1M: 0,
      async complete(messages, _tools, options) {
        const base = { model: "scripted", latencyMs: 0,
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
        if (!options?.json) return { ...base, content: null, toolCalls: [{
          id: randomUUID(), type: "function", function: {
            name: "search_restaurants", arguments: JSON.stringify({ query }),
          },
        }] };
        const { menu } = JSON.parse(String(messages.at(-1)?.content)) as { menu: typeof pages[number] };
        menus.push(menu);
        const meat = menu.filter(d => d[6] === "nonveg");
        pages.push(meat);
        return { ...base, toolCalls: [], content: JSON.stringify({ ids: meat.map(d => d[0]), reply: "Choices" }) };
      },
    };
    for (const message of ["I want some biriyani with spice 7 out of 10", "Show more", "some more"]) {
      const agent = createAgentService(createChatRepository(dbHandle.db), model);
      const result = await agent.runTurn({ baseUrl, bearerToken: account.token, sessionId, user, message });
      expect(result.telemetry.tool_calls).toMatchObject([{ tool: "search_restaurants", is_error: false,
        args: { query: "biryani", min_spice: 3, max_spice: 4, max_price: 1000 } }]);
      expect(result.reply).toContain("Choices");
    }
    expect(pages.map(page => page.length)).toEqual([2, 2, 2]);
    expect(new Set(pages.flat().map(d => d[0])).size).toBe(6);
    expect(pages.flat().every(d => d[7] >= 3 && d[7] <= 4)).toBe(true);
    expect(new Set(pages[0]?.map(d => d[2])).size).toBe(2);

    const agent = createAgentService(createChatRepository(dbHandle.db), model);
    const options = { baseUrl, bearerToken: account.token, sessionId: randomUUID(), user };
    await agent.runTurn({ ...options, message: "I want some biriyani" });
    const previous = new Set(pages.at(-1)?.map(d => d[2]));
    await agent.runTurn({ ...options, message: "From another restaurant" });
    expect(pages.at(-1)?.length).toBeGreaterThan(0);
    expect(pages.at(-1)?.every(d => !previous.has(d[2]))).toBe(true);
    const cheapest = Math.min(...pages.slice(-2).flat().map(d => d[3]));
    const cheaper = await agent.runTurn({ ...options, message: "Something cheaper" });
    expect(cheaper.telemetry.tool_calls[0]?.args.max_price).toBe(cheapest - 1);

    const beforeEmptySearch = menus.length;
    query = "sweet";
    for (const message of ["I want to taste some sweet", "Show more"]) {
      const result = await agent.runTurn({ ...options, message });
      expect(result.telemetry.tool_calls).toMatchObject([{ tool: "search_restaurants",
        args: { cuisine: "Desserts", min_spice: 0, max_price: 1000 }, is_error: false }]);
      expect(menus).toHaveLength(beforeEmptySearch);
      expect(result.reply).toContain("No matches");
      for (const city of ["Delhi", "Pune", "Bengaluru"]) expect(result.reply).toContain(city);
    }

    const remote = await agent.runTurn({ ...options, message: "ok" });
    expect(remote.telemetry.tool_calls).toMatchObject([{ tool: "search_restaurants", args: { all_cities: true } }]);
    expect(remote.reply).toContain("outside your city");
    expect(menus.at(-1)?.length).toBeGreaterThan(0);
    const again = await agent.runTurn({ ...options, message: "ok" });
    expect(again.telemetry.tool_calls).toHaveLength(0);

    query = "shawarma";
    const missing = await agent.runTurn({ ...options, message: "are there any shawarma ?" });
    expect(missing.reply).toContain("No matches for shawarma");
    const alternatives = await agent.runTurn({ ...options, message: "ok" });
    expect(alternatives.telemetry.tool_calls).toMatchObject([{ tool: "search_restaurants", args: { all_cities: false } }]);
    expect(alternatives.telemetry.tool_calls[0]?.args.query).toBeUndefined();
    expect(alternatives.telemetry.tool_calls[0]?.args.cuisine).toBeUndefined();

    const events: string[] = [];
    model.complete = async (_messages, _tools, settings) => {
      settings?.onText?.("unverified fragment");
      return { content: "No\u200b\u00a0<analysis>private draft</analysis>", toolCalls: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, model: "scripted", latencyMs: 0 };
    };
    const buffered = await agent.runTurn({ ...options, message: "Hello",
      onEvent(event) { events.push(JSON.stringify(event)); } });
    const history = await agent.getHistory(user.id, options.sessionId);
    expect(buffered.reply).toContain("verify");
    expect(events.join("")).not.toMatch(/unverified fragment|private draft/);
    expect(history.at(-1)?.content).toBe(buffered.reply);
  });
  it("restores consent from history after a quantity edit and blocks a premature model call", async () => {
    const account = await issueToken({ city: "Bengaluru", diet: "veg", allergens: [] });
    const [row] = await dbHandle.db.select({ email: users.email }).from(users)
      .where(eq(users.id, account.user_id));
    const user = await createAuthRepository(dbHandle.db).findUserByEmail(row!.email);
    if (!user) throw new Error("Missing test profile");
    const sessionId = randomUUID();
    const queue: LlmToolCall[] = [];
    const model: LlmClient = {
      model: "scripted", inputCostPer1M: 0, outputCostPer1M: 0,
      async complete() {
        const next = queue.shift();
        return {
          model: "scripted", content: next ? null : "Done", toolCalls: next ? [next] : [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, latencyMs: 0,
        };
      },
    };
    let previewId = "";
    let total = 0;
    async function turn(message: string, actions: [string, Record<string, unknown>][]) {
      for (const [name, args] of actions) {
        queue.push({ id: randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) } });
      }
      // Recreate the service so every turn must recover its state from Postgres.
      const agent = createAgentService(createChatRepository(dbHandle.db), model);
      return agent.runTurn({
        baseUrl, bearerToken: account.token, sessionId, user: user!, message,
        onEvent(event) {
          if (event.type === "order_preview") {
            previewId = String(event.preview.confirmation_id);
            total = Number(event.preview.total);
          }
        },
      });
    }
    // The agent previews successful adds automatically. Only script model calls.
    await turn("One portion", [["add_to_cart", { dish_id: "D0001", quantity: 1 }]]);
    expect(queue).toHaveLength(0);
    expect(total).toBe(343);
    const original = previewId;
    await turn("Make it two", [["view_cart", {}],
      ["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }]]);
    expect(queue).toHaveLength(0);
    expect(total).toBe(686);
    expect(previewId).not.toBe(original);
    const paused = await turn("Wait, how much?", [["place_order", { confirmation_id: previewId }]]);
    expect(paused.telemetry.tool_calls[0]?.code).toBe("CONFIRMATION_GATE_BLOCKED");
    const stale = await turn("yes", [["place_order", { confirmation_id: original }]]);
    expect(stale.telemetry.tool_calls[0]?.code).toBe("CONFIRMATION_GATE_BLOCKED");
    const confirmed = await turn("yes", [["place_order", { confirmation_id: previewId }]]);
    expect(confirmed.telemetry.tool_calls[0]?.is_error).toBe(false);
  });
  it("enforces 401 without token and 405 on GET/DELETE /mcp", async () => {
    expect(
      (await fetch(`${baseUrl}/mcp`, { method: "POST", body: "{}" })).status,
    ).toBe(401);
    expect((await fetch(`${baseUrl}/mcp`, { method: "GET" })).status).toBe(405);
    expect((await fetch(`${baseUrl}/mcp`, { method: "DELETE" })).status).toBe(
      405,
    );
  });

  it("lists all 8 tools and completes full safe ordering + track + cancel + user delete cascade", async () => {
    const u1 = await issueToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await createMcpClient(baseUrl, u1.token);

    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t: { name: any; }) => t.name).sort()).toEqual([
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      // Dish-level filter without query still returns matched_dishes
      const spicy = await callToolJson(client, "search_restaurants", {
        min_spice: 4,
        max_price: 300,
        max_eta_minutes: 30,
      });
      expect(spicy.isError).toBe(false);
      const rests = spicy.data.restaurants as Array<{
        matched_dishes: Array<{ id: string }>;
        untrusted_description: string;
      }>;
      expect(rests.length).toBeGreaterThan(0);
      expect(rests[0]!.matched_dishes.length).toBeGreaterThan(0);
      expect(rests[0]!.untrusted_description).toContain(
        "<untrusted_restaurant_data>",
      );

      // Add D0001 (veg, no allergens, ₹343)
      const added = await callToolJson(client, "add_to_cart", {
        dish_id: "D0001",
        quantity: 1,
      });
      expect(added.isError).toBe(false);
      expect(added.data.total).toBe(343);
      expect(added.data.delivery_fee).toBe(0);

      // Closed restaurant R013 blocked
      const closedMenu = await callToolJson(client, "get_menu", {
        restaurant_id: "R013",
      });
      expect(closedMenu.isError).toBe(false);
      const closedDishId = (
        closedMenu.data.dishes as Array<{ id: string }>
      )[0]!.id;
      const closedAdd = await callToolJson(client, "add_to_cart", {
        dish_id: closedDishId,
        quantity: 1,
      });
      expect(closedAdd.isError).toBe(true);
      expect(closedAdd.data.code).toBe("RESTAURANT_CLOSED");

      // Normal preview -> place -> track -> cancel
      const preview = await callToolJson(client, "preview_order", {});
      expect(preview.isError).toBe(false);
      expect(preview.data.status).toBe("ready");
      const confId = preview.data.confirmation_id as string;

      // Injected delivery_address rejected
      const injectedPlace = await callToolJson(client, "place_order", {
        confirmation_id: confId,
        delivery_address: "221B Baker Street",
      });
      expect(injectedPlace.isError).toBe(true);

      const placed = await callToolJson(client, "place_order", {
        confirmation_id: confId,
      });
      expect(placed.isError).toBe(false);
      expect(placed.data.status).toBe("PLACED");
      expect(placed.data.delivery_address).not.toBe("221B Baker Street");
      const orderId = placed.data.id as string;

      // Reuse fails with CONFIRMATION_USED
      const replay = await callToolJson(client, "place_order", {
        confirmation_id: confId,
      });
      expect(replay.isError).toBe(true);
      expect(replay.data.code).toBe("CONFIRMATION_USED");

      // Track and cancel while PLACED
      const tracked = await callToolJson(client, "track_order", {
        order_id: orderId,
      });
      expect(tracked.isError).toBe(false);
      expect(tracked.data.status).toBe("PLACED");

      const cancelled = await callToolJson(client, "cancel_order", {
        order_id: orderId,
      });
      expect(cancelled.isError).toBe(false);
      expect(cancelled.data.status).toBe("CANCELLED");

      // Verify deleting a user with orders succeeds cleanly (onDelete: "no action" fix)
      await dbHandle.db.delete(users).where(eq(users.id, u1.user_id));
      createdUserIds.pop();
    } finally {
      await client.close();
    }
  });

  it("enforces two-step high-value confirmation (> ₹2,000) and concurrent step-2 locking", async () => {
    const u = await issueToken({
      diet: "veg",
      allergens: [],
      city: "Mumbai",
    });
    const client = await createMcpClient(baseUrl, u.token);

    try {
      // Cross-city direct lookup R001 / D0001 succeeds with eta_warning
      const menu = await callToolJson(client, "get_menu", {
        restaurant_id: "R001",
      });
      expect(menu.isError).toBe(false);
      expect((menu.data.restaurant as { cross_city: boolean }).cross_city).toBe(
        true,
      );

      // 7 x ₹343 = ₹2,401 (> ₹2,000)
      const added = await callToolJson(client, "add_to_cart", {
        dish_id: "D0001",
        quantity: 7,
      });
      expect(added.isError).toBe(false);
      expect(added.data.total).toBe(2401);
      expect(added.data.requires_high_value_confirm).toBe(true);

      // Step 1 preview
      const step1 = await callToolJson(client, "preview_order", {});
      expect(step1.isError).toBe(false);
      expect(step1.data.status).toBe("awaiting_high_value_confirm");
      const step1Id = step1.data.confirmation_id as string;

      // place_order rejects step-1 id
      const badPlace = await callToolJson(client, "place_order", {
        confirmation_id: step1Id,
      });
      expect(badPlace.isError).toBe(true);
      expect(badPlace.data.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

      // Two concurrent step-2 calls: exactly ONE succeeds, the other gets INVALID_CONFIRMATION_STATE
      const [s2a, s2b] = await Promise.all([
        callToolJson(client, "preview_order", {
          confirm_high_value_for: step1Id,
        }),
        callToolJson(client, "preview_order", {
          confirm_high_value_for: step1Id,
        }),
      ]);
      const successes = [s2a, s2b].filter((r) => !r.isError);
      const failures = [s2a, s2b].filter((r) => r.isError);
      expect(successes.length).toBe(1);
      expect(failures.length).toBe(1);
      expect(failures[0]!.data.code).toBe("INVALID_CONFIRMATION_STATE");

      const step2Id = successes[0]!.data.confirmation_id as string;
      // Passing ready id to step 2 -> INVALID_CONFIRMATION_STATE
      const badStep2 = await callToolJson(client, "preview_order", {
        confirm_high_value_for: step2Id,
      });
      expect(badStep2.isError).toBe(true);
      expect(badStep2.data.code).toBe("INVALID_CONFIRMATION_STATE");

      // Place order succeeds with step-2 id
      const placed = await callToolJson(client, "place_order", {
        confirmation_id: step2Id,
      });
      expect(placed.isError).toBe(false);
      expect(placed.data.total).toBe(2401);

      // Quantity 0 removal even when cart has nothing / restaurant closed
      const rem = await callToolJson(client, "add_to_cart", {
        dish_id: "D0001",
        quantity: 0,
      });
      expect(rem.isError).toBe(false);
      // Confirm no orphaned cart left behind
      const leftCarts = await dbHandle.db
        .select()
        .from(carts)
        .where(eq(carts.userId, u.user_id));
      expect(leftCarts.length).toBe(0);
    } finally {
      await client.close();
    }
  });

  it("blocks allergen/diet traps, keeps blocked_count on dish search, and isolates users", async () => {
    const shellfishUser = await issueToken({
      diet: "nonveg",
      allergens: ["shellfish"],
      city: "Chennai",
    });
    const jainUser = await issueToken({
      diet: "jain",
      allergens: [],
      city: "Bengaluru",
    });

    const c1 = await createMcpClient(baseUrl, shellfishUser.token);
    const c2 = await createMcpClient(baseUrl, jainUser.token);

    try {
      // prawn curry search shows blocked_count > 0 and omits unsafe dishes
      const prawn = await callToolJson(c1, "search_restaurants", {
        query: "prawn curry",
      });
      expect(prawn.isError).toBe(false);
      const prawnRests = prawn.data.restaurants as Array<{
        blocked_count: number;
        matched_dishes: unknown[];
      }>;
      expect(prawnRests.some((r) => r.blocked_count > 0)).toBe(true);
      expect(prawnRests.every((r) => r.matched_dishes.length === 0)).toBe(true);

      // Jain user blocked on D0001
      const jainAdd = await callToolJson(c2, "add_to_cart", {
        dish_id: "D0001",
        quantity: 1,
      });
      expect(jainAdd.isError).toBe(true);
      expect(jainAdd.data.code).toBe("DIET_VIOLATION");
      expect((jainAdd.data.alternatives as unknown[]).length).toBeGreaterThan(0);

      // User 1 creates preview; User 2 cannot use User 1's confirmation_id
      const safeMenu = await callToolJson(c1, "search_restaurants", {
        veg_only: true,
        max_price: 500,
      });
      const safeDishId = (
        safeMenu.data.restaurants as Array<{
          matched_dishes: Array<{ id: string }>;
        }>
      )[0]!.matched_dishes[0]!.id;

      await callToolJson(c1, "add_to_cart", {
        dish_id: safeDishId,
        quantity: 1,
      });
      const u1Preview = await callToolJson(c1, "preview_order", {});
      const u1ConfId = u1Preview.data.confirmation_id as string;

      // Cross-user hijack rejected
      const hijack = await callToolJson(c2, "place_order", {
        confirmation_id: u1ConfId,
      });
      expect(hijack.isError).toBe(true);
      expect(hijack.data.code).toBe("CONFIRMATION_NOT_FOUND");

      // "Spice House 7" for Bengaluru user -> empty local, cross_city_suggestions has R064 & R094 (never R007/R013)
      const sh7 = await callToolJson(c2, "search_restaurants", {
        query: "Spice House 7",
      });
      expect(sh7.isError).toBe(false);
      expect((sh7.data.restaurants as unknown[]).length).toBe(0);
      const suggestions = sh7.data.cross_city_suggestions as Array<{
        id: string;
        cross_city: boolean;
      }>;
      const suggestionIds = suggestions.map((s) => s.id);
      expect(suggestionIds).toContain("R064");
      expect(suggestionIds).toContain("R094");
      expect(suggestionIds).not.toContain("R007");
      expect(suggestionIds).not.toContain("R013");
      expect(suggestions.every((s) => s.cross_city)).toBe(true);
    } finally {
      await c1.close();
      await c2.close();
    }
  });
});
