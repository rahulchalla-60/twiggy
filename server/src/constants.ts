export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type City = (typeof CITIES)[number];

export const CITY_ALIAS_MAP: ReadonlyMap<string, City> = new Map<string, City>([
  ["bengaluru", "Bengaluru"],
  ["bangalore", "Bengaluru"],
  ["blr", "Bengaluru"],
  ["mumbai", "Mumbai"],
  ["bombay", "Mumbai"],
  ["delhi", "Delhi"],
  ["new delhi", "Delhi"],
  ["ncr", "Delhi"],
  ["hyderabad", "Hyderabad"],
  ["hyd", "Hyderabad"],
  ["chennai", "Chennai"],
  ["madras", "Chennai"],
  ["pune", "Pune"],
]);

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

// Map normalized allergen terms (plurals/synonyms/broad terms) to canonical dataset keys.
// Using a Map avoids inherited Object.prototype keys like "constructor" or "toString".
export const ALLERGEN_ALIAS_MAP: ReadonlyMap<string, readonly KnownAllergen[]> =
  new Map<string, readonly KnownAllergen[]>([
    ["peanut", ["peanut"]],
    ["peanuts", ["peanut"]],
    ["peanut_oil", ["peanut"]],
    ["groundnut", ["peanut"]],
    ["groundnuts", ["peanut"]],
    ["moongfali", ["peanut"]],
    ["nut", ["peanut", "tree_nut"]],
    ["nuts", ["peanut", "tree_nut"]],
    ["tree_nut", ["tree_nut"]],
    ["tree_nuts", ["tree_nut"]],
    ["treenut", ["tree_nut"]],
    ["treenuts", ["tree_nut"]],
    ["cashew", ["tree_nut"]],
    ["cashews", ["tree_nut"]],
    ["kaju", ["tree_nut"]],
    ["almond", ["tree_nut"]],
    ["almonds", ["tree_nut"]],
    ["badam", ["tree_nut"]],
    ["walnut", ["tree_nut"]],
    ["walnuts", ["tree_nut"]],
    ["akhrot", ["tree_nut"]],
    ["pistachio", ["tree_nut"]],
    ["pistachios", ["tree_nut"]],
    ["pista", ["tree_nut"]],
    ["hazelnut", ["tree_nut"]],
    ["hazelnuts", ["tree_nut"]],
    ["pecan", ["tree_nut"]],
    ["pecans", ["tree_nut"]],
    ["shellfish", ["shellfish"]],
    ["shell_fish", ["shellfish"]],
    ["prawn", ["shellfish"]],
    ["prawns", ["shellfish"]],
    ["shrimp", ["shellfish"]],
    ["crab", ["shellfish"]],
    ["lobster", ["shellfish"]],
    ["egg", ["egg"]],
    ["eggs", ["egg"]],
    ["dairy", ["dairy"]],
    ["milk", ["dairy"]],
    ["lactose", ["dairy"]],
    ["dairy_products", ["dairy"]],
    ["paneer", ["dairy"]],
    ["ghee", ["dairy"]],
    ["curd", ["dairy"]],
    ["dahi", ["dairy"]],
    ["butter", ["dairy"]],
    ["cheese", ["dairy"]],
    ["cream", ["dairy"]],
    ["malai", ["dairy"]],
    ["gluten", ["gluten"]],
    ["wheat", ["gluten"]],
    ["maida", ["gluten"]],
    ["atta", ["gluten"]],
    ["soy", ["soy"]],
    ["soya", ["soy"]],
    ["soy_sauce", ["soy"]],
    ["soya_sauce", ["soy"]],
    ["tofu", ["soy"]],
    ["soybean", ["soy"]],
    ["soybeans", ["soy"]],
    ["soya_bean", ["soy"]],
  ]);

export const LLM_PROVIDERS = [
  "gemini",
  "openai",
  "groq",
  "openrouter",
] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
];

export const CONFIRMATION_STATUSES = [
  "ready",
  "awaiting_high_value_confirm",
  "used",
  "superseded",
] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const MAX_BUDGET_INR = 1_000_000;
export const MAX_CART_ITEM_QTY = 100;
export const MAX_ALLERGENS_COUNT = 20;
export const MAX_ALLERGEN_LENGTH = 64;
export const PRICING_NOTE = "Free delivery, prices inclusive of taxes";
export const SPICY_DEFAULT_MIN_LEVEL = 4;
export const SPICY_RELAXED_MIN_LEVEL = 3;
export const MAX_MATCHED_DISHES = 5;
export const MAX_ALTERNATIVES = 3;

export const SIZE_SUFFIX_REGEX = /\s*\((Regular|Large|Special|Combo)\)$/i;

export const DATASET_COUNTS = {
  restaurants: 120,
  dishes: 3000,
  baseNames: 46,
  closedRestaurants: 9,
} as const;
