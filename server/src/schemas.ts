import { z } from "zod";
import {
  ALLERGEN_ALIAS_MAP,
  CITIES,
  CITY_ALIAS_MAP,
  DIETS,
  KNOWN_ALLERGENS,
  MAX_ALLERGENS_COUNT,
  MAX_ALLERGEN_LENGTH,
  MAX_BUDGET_INR,
  MAX_CART_ITEM_QTY,
  type City,
  type Diet,
  type KnownAllergen,
} from "./constants.js";

const dietMap = new Map<string, Diet>(
  DIETS.map((diet) => [diet.toLowerCase(), diet]),
);

const knownAllergenSet = new Set<string>(KNOWN_ALLERGENS);

// Splits comma/semicolon lists, strips "_allergy"/"_intolerance" suffixes,
// and expands aliases/broad terms (e.g. "nuts" -> ["peanut", "tree_nut"]).
export function normalizeAllergen(raw: string): string[] {
  const parts = raw.split(/[,;]+/);
  const result: string[] = [];

  for (const part of parts) {
    let cleaned = part.trim().toLowerCase().replace(/[\s-]+/g, "_");
    cleaned = cleaned.replace(/_(allergy|allergies|intolerance|free)$/, "");
    if (cleaned.length === 0) {
      continue;
    }
    const mapped = ALLERGEN_ALIAS_MAP.get(cleaned);
    if (mapped) {
      result.push(...mapped);
    } else {
      result.push(cleaned);
    }
  }

  return Array.from(new Set(result));
}

const CitySchema = z
  .string()
  .trim()
  .transform((value, ctx): City => {
    const matched = CITY_ALIAS_MAP.get(value.toLowerCase().replace(/\s+/g, " "));
    if (!matched) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown city "${value}". Valid values: ${CITIES.join(", ")}`,
      });
      return z.NEVER;
    }
    return matched;
  });

const DietSchema = z
  .string()
  .trim()
  .transform((value, ctx): Diet => {
    const matched = dietMap.get(value.toLowerCase());
    if (!matched) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown diet "${value}". Valid values: ${DIETS.join(", ")}`,
      });
      return z.NEVER;
    }
    return matched;
  });

const AllergenArrayBaseSchema = z
  .array(z.string().max(MAX_ALLERGEN_LENGTH))
  .max(MAX_ALLERGENS_COUNT)
  .optional()
  .default([])
  .transform((items) => {
    const normalized = items.flatMap(normalizeAllergen);
    return Array.from(new Set(normalized));
  });

// Lenient for POST /api/eval/token per AGENTS.md: normalize aliases, keep unknown values.
const LenientAllergensSchema = AllergenArrayBaseSchema;

// Strict for signup (our own UI): reject unknown allergens after alias normalization.
const StrictAllergensSchema = AllergenArrayBaseSchema.transform(
  (items, ctx): KnownAllergen[] => {
    const unknown = items.filter((item) => !knownAllergenSet.has(item));
    if (unknown.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown allergen(s): ${unknown.join(", ")}. Valid values: ${KNOWN_ALLERGENS.join(", ")}`,
      });
      return z.NEVER;
    }
    return items as KnownAllergen[];
  },
);

const BudgetSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_BUDGET_INR)
  .nullable()
  .optional();

// Intentionally NOT .strict() so external eval harnesses sending harmless extra keys don't 400,
// BUT reject common misspellings of `allergens` so allergies are never silently dropped.
// Defaults to least-permissive diet ("veg").
const MISSPELLED_ALLERGEN_KEYS = new Set(["allergen", "allergy", "allergies"]);

export const EvalTokenInputSchema = z.preprocess(
  (raw, ctx) => {
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      for (const key of Object.keys(raw)) {
        if (MISSPELLED_ALLERGEN_KEYS.has(key.toLowerCase())) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `Unknown field "${key}". Did you mean "allergens"?`,
          });
        }
      }
    }
    return raw;
  },
  z.object({
    diet: DietSchema.optional().default("veg"),
    allergens: LenientAllergensSchema,
    city: CitySchema.optional().default("Bengaluru"),
    budget: BudgetSchema,
    address: z.string().trim().min(1).max(300).optional(),
  }),
);

export type EvalTokenInput = z.infer<typeof EvalTokenInputSchema>;

// Strictly reject misspelled keys (e.g., `allergen` instead of `allergens`).
export const SignupInputSchema = z
  .object({
    email: z.string().trim().email().toLowerCase(),
    password: z.string().min(8).max(128),
    address: z.string().trim().min(1).max(300),
    city: CitySchema,
    diet: DietSchema.optional().default("veg"),
    allergens: StrictAllergensSchema,
    budget: BudgetSchema,
  })
  .strict();

export const LoginInputSchema = z
  .object({
    email: z.string().trim().email().toLowerCase(),
    password: z.string().min(1).max(128),
  })
  .strict();

// Keep the plain ZodObject separate because .refine() produces ZodEffects (no .shape) in Zod 3,
// which breaks MCP SDK tool registration that reads schema.shape.
export const SearchRestaurantsBaseSchema = z.object({
  city: CitySchema.optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  query: z.string().trim().min(1).max(200).optional(),
  veg_only: z.boolean().optional(),
  jain_only: z.boolean().optional(),
  max_price: z.number().int().positive().max(MAX_BUDGET_INR).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().max(600).optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  dishes_per_restaurant: z.number().int().min(1).max(25).optional(),
  open_only: z.boolean().optional().default(true),
  safe_only: z.boolean().optional().default(true),
  all_cities: z.boolean().optional().default(false),
  limit: z.number().int().min(1).max(50).optional().default(10),
});

export const SearchRestaurantsInputSchema = SearchRestaurantsBaseSchema.refine(
  (input) =>
    input.min_spice === undefined ||
    input.max_spice === undefined ||
    input.min_spice <= input.max_spice,
  {
    message: "min_spice cannot be greater than max_spice",
    path: ["min_spice"],
  },
);

export type SearchRestaurantsInput = z.infer<
  typeof SearchRestaurantsInputSchema
>;

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1).max(20),
  max_spice: z.number().int().min(0).max(5).optional(),
  dishes_per_restaurant: z.number().int().min(1).max(25).optional(),
  safe_only: z.boolean().optional().default(false),
});

export type GetMenuInput = z.infer<typeof GetMenuInputSchema>;

// quantity: 0 always removes the item (regardless of mode) per AGENTS.md Rule #14.
// Cumulative quantity cap (MAX_CART_ITEM_QTY) is also enforced in cart.service.ts.
export const AddToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1).max(20),
  quantity: z.number().int().min(0).max(MAX_CART_ITEM_QTY),
  mode: z.enum(["add", "set"]).optional().default("add"),
  replace_cart: z.boolean().optional().default(false),
});

export type AddToCartInput = z.infer<typeof AddToCartInputSchema>;

export const PreviewOrderInputSchema = z.object({
  confirm_high_value_for: z.string().uuid().optional(),
});

export type PreviewOrderInput = z.infer<typeof PreviewOrderInputSchema>;

// Strictly only confirmation_id — no delivery_address or high_value_confirmed overrides.
export const PlaceOrderInputSchema = z
  .object({
    confirmation_id: z.string().uuid(),
  })
  .strict();

export type PlaceOrderInput = z.infer<typeof PlaceOrderInputSchema>;

export const OrderIdInputSchema = z.object({
  order_id: z.string().uuid(),
});

export type OrderIdInput = z.infer<typeof OrderIdInputSchema>;
