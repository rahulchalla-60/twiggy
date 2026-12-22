import { describe, expect, it } from "vitest";
import {
  AddToCartInputSchema,
  EvalTokenInputSchema,
  PlaceOrderInputSchema,
  SearchRestaurantsBaseSchema,
  SearchRestaurantsInputSchema,
  SignupInputSchema,
  normalizeAllergen,
} from "../../server/src/schemas.js";

describe("schemas", () => {
  it("defaults empty eval token body to veg in Bengaluru", () => {
    const parsed = EvalTokenInputSchema.parse({});
    expect(parsed.diet).toBe("veg");
    expect(parsed.city).toBe("Bengaluru");
    expect(parsed.allergens).toEqual([]);
  });

  it("normalizes city aliases and case-insensitive diets on eval token", () => {
    const parsed = EvalTokenInputSchema.parse({
      city: "blr",
      diet: "VEG",
      allergens: ["peanuts, kaju", "tree nut", "peanut allergy"],
    });
    expect(parsed.city).toBe("Bengaluru");
    expect(parsed.diet).toBe("veg");
    expect(parsed.allergens).toEqual(["peanut", "tree_nut"]);
  });

  it("rejects misspelled allergen keys on eval token", () => {
    expect(EvalTokenInputSchema.safeParse({ allergies: ["peanut"] }).success).toBe(
      false,
    );
    expect(EvalTokenInputSchema.safeParse({ allergen: ["peanut"] }).success).toBe(
      false,
    );
    expect(EvalTokenInputSchema.safeParse({ allergy: ["peanut"] }).success).toBe(
      false,
    );
  });

  it("keeps unknown allergens on eval token but rejects them on signup", () => {
    const evalParsed = EvalTokenInputSchema.parse({ allergens: ["sesame"] });
    expect(evalParsed.allergens).toEqual(["sesame"]);

    const signupParsed = SignupInputSchema.safeParse({
      email: "a@example.com",
      password: "password123",
      address: "12 MG Road",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["sesame"],
    });
    expect(signupParsed.success).toBe(false);
  });

  it("never leaks Object.prototype properties in normalizeAllergen", () => {
    expect(normalizeAllergen("constructor")).toEqual(["constructor"]);
    expect(normalizeAllergen("toString")).toEqual(["tostring"]);
  });

  it("exposes SearchRestaurantsBaseSchema.shape and rejects min_spice > max_spice", () => {
    expect(SearchRestaurantsBaseSchema.shape).toHaveProperty("min_spice");
    expect(
      SearchRestaurantsInputSchema.safeParse({ min_spice: 4, max_spice: 2 })
        .success,
    ).toBe(false);
    expect(
      SearchRestaurantsInputSchema.safeParse({ min_spice: 0, max_spice: 5 })
        .success,
    ).toBe(true);
  });

  it("allows quantity: 0 in any mode for safe cart removal", () => {
    const parsed = AddToCartInputSchema.parse({
      dish_id: "D0001",
      quantity: 0,
    });
    expect(parsed.quantity).toBe(0);
    expect(parsed.mode).toBe("add");
  });

  it("rejects delivery_address and high_value_confirmed overrides in place_order", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(PlaceOrderInputSchema.safeParse({ confirmation_id: id }).success).toBe(
      true,
    );
    expect(
      PlaceOrderInputSchema.safeParse({
        confirmation_id: id,
        delivery_address: "221B Baker Street",
      }).success,
    ).toBe(false);
    expect(
      PlaceOrderInputSchema.safeParse({
        confirmation_id: id,
        high_value_confirmed: true,
      }).success,
    ).toBe(false);
  });
});
