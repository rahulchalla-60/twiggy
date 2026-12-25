import http from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../server/src/app.js";
import { loadConfig } from "../../server/src/config.js";
import { createDb, type DbHandle } from "../../server/src/db/client.js";
import { users } from "../../server/src/db/schema.js";

async function withServer(
  evalMode: boolean,
  run: (baseUrl: string) => Promise<void>,
  dbHandle: DbHandle,
): Promise<void> {
  const baseConfig = loadConfig();
  const app = createApp({
    db: dbHandle.db,
    config: { ...baseConfig, EVAL_MODE: evalMode },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe("POST /api/eval/token & auth isolation", () => {
  let dbHandle: DbHandle;

  const createdUserIds: string[] = [];

  beforeAll(() => {
    dbHandle = createDb(loadConfig().DATABASE_URL);
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await dbHandle.db.delete(users).where(eq(users.id, userId));
    }
    await dbHandle.close();
  });

  it("handles empty body, city aliases, misspelled allergies, sesame warning, and isolation", async () => {
    await withServer(
      true,
      async (baseUrl) => {
        // 1. Empty body -> defaults to veg in Bengaluru
        const r1 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(r1.status).toBe(200);
        const j1 = (await r1.json()) as {
          token: string;
          user_id: string;
          unverified_allergens: string[];
        };
        expect(j1.token).toBeTruthy();
        expect(j1.unverified_allergens).toEqual([]);
        createdUserIds.push(j1.user_id);

        const p1 = await fetch(`${baseUrl}/api/profile`, {
          headers: { authorization: `Bearer ${j1.token}` },
        });
        expect(p1.status).toBe(200);
        const prof1 = (await p1.json()) as {
          user: { id: string; city: string; diet: string; email: string };
        };
        expect(prof1.user.city).toBe("Bengaluru");
        expect(prof1.user.diet).toBe("veg");
        expect(prof1.user.email).toMatch(/^eval_.+@twiggy\.local$/);

        // 2. Misspelled key -> 400
        const rBad = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ allergies: ["peanut"] }),
        });
        expect(rBad.status).toBe(400);

        // 3. "blr" alias + "sesame" unknown allergen accepted & reported
        const r2 = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            city: "blr",
            diet: "VEG",
            allergens: ["sesame", "peanuts"],
          }),
        });
        expect(r2.status).toBe(200);
        const j2 = (await r2.json()) as {
          token: string;
          user_id: string;
          unverified_allergens: string[];
        };
        expect(j2.user_id === j1.user_id).toBe(false);
        expect(j2.unverified_allergens).toEqual(["sesame"]);
        createdUserIds.push(j2.user_id);

        const p2 = await fetch(`${baseUrl}/api/profile`, {
          headers: { authorization: `Bearer ${j2.token}` },
        });
        const prof2 = (await p2.json()) as {
          user: { city: string; diet: string; allergens: string[] };
        };
        expect(prof2.user.city).toBe("Bengaluru");
        expect(prof2.user.diet).toBe("veg");
        expect(prof2.user.allergens).toEqual(["sesame", "peanut"]);

        // 4. Missing/bad token -> 401
        const rUnauth = await fetch(`${baseUrl}/api/profile`);
        expect(rUnauth.status).toBe(401);
        const rInvalid = await fetch(`${baseUrl}/api/profile`, {
          headers: { authorization: "Bearer bogus-token" },
        });
        expect(rInvalid.status).toBe(401);
      },
      dbHandle,
    );
  });

  it("returns 404 when EVAL_MODE=false and rejects already-issued eval tokens", async () => {
    let issuedToken = "";
    await withServer(
      true,
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(res.status).toBe(200);
        const json = (await res.json()) as { token: string; user_id: string };
        issuedToken = json.token;
        createdUserIds.push(json.user_id);
      },
      dbHandle,
    );

    await withServer(
      false,
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(res.status).toBe(404);

        const profileRes = await fetch(`${baseUrl}/api/profile`, {
          headers: { authorization: `Bearer ${issuedToken}` },
        });
        expect(profileRes.status).toBe(401);
      },
      dbHandle,
    );
  });

  it("returns 413 for oversized JSON body and 409 on concurrent duplicate signup", async () => {
    await withServer(
      true,
      async (baseUrl) => {
        const huge = await fetch(`${baseUrl}/api/eval/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ address: "a".repeat(300_000) }),
        });
        expect(huge.status).toBe(413);

        const email = `race_${Date.now()}@example.com`;
        const body = JSON.stringify({
          email,
          password: "password123",
          address: "12 MG Road",
          city: "Bengaluru",
          diet: "veg",
          allergens: [],
        });
        const [a, b] = await Promise.all([
          fetch(`${baseUrl}/api/auth/signup`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          }),
          fetch(`${baseUrl}/api/auth/signup`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          }),
        ]);
        const statuses = [a.status, b.status].sort();
        expect(statuses).toEqual([201, 409]);

        const winner = a.status === 201 ? a : b;
        const winnerJson = (await winner.json()) as { user: { id: string } };
        createdUserIds.push(winnerJson.user.id);
      },
      dbHandle,
    );
  });
});
