import { describe, expect, it } from "vitest";
import {
  fuzzyScore,
  isDessertQuery,
} from "../../server/src/modules/catalog/fuzzy.js";
import { computeReachedStages } from "../../server/src/modules/orders/simulator.js";

describe("fuzzy matcher", () => {
  it("ranks Spice House 64/94 above Dosa Junction 7 for 'Spice House 7'", () => {
    const sh64 = fuzzyScore("Spice House 7", "Spice House 64");
    const sh94 = fuzzyScore("Spice House 7", "Spice House 94");
    const dj7 = fuzzyScore("Spice House 7", "Dosa Junction 7");
    expect(sh64).toBeGreaterThan(0.65);
    expect(sh94).toBeGreaterThan(0.65);
    expect(sh64).toBeGreaterThan(dj7);
    expect(sh94).toBeGreaterThan(dj7);
  });

  it("matches substring dish names and dessert keywords", () => {
    expect(
      fuzzyScore("chicken biryani", "Hyderabadi Chicken Biryani"),
    ).toBeGreaterThan(0.9);
    expect(fuzzyScore("paner biryani", "Paneer Biryani")).toBeGreaterThan(0.65);
    expect(isDessertQuery("dessert")).toBe(true);
    expect(isDessertQuery("a dessert under 150")).toBe(true);
    expect(isDessertQuery("biryani")).toBe(false);
  });
});

describe("lazy order simulator", () => {
  const simConfig = {
    SIM_ACCEPTED_MS: 1000,
    SIM_PREPARING_MS: 2000,
    SIM_OUT_FOR_DELIVERY_MS: 4000,
    SIM_DELIVERED_MS: 6000,
  };

  it("advances purely from elapsed time without timers", () => {
    const start = new Date("2026-12-22T10:00:00.000Z");
    const at = (ms: number): string[] =>
      computeReachedStages(start, new Date(start.getTime() + ms), simConfig).map(
        (s) => s.status,
      );

    expect(at(0)).toEqual(["PLACED"]);
    expect(at(1000)).toEqual(["PLACED", "ACCEPTED"]);
    expect(at(2500)).toEqual(["PLACED", "ACCEPTED", "PREPARING"]);
    expect(at(4500)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
    ]);
    expect(at(7000)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
  });
});
