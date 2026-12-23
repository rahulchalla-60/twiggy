import { z } from "zod";
import { ORDER_STATUSES, VEG_TYPES } from "../constants.js";

const warnings = {
  unverified_allergens: z.array(z.string()),
  unverified_warning: z.string().nullable(),
};
const safety = {
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  safe_for_user: z.boolean(),
  blocked_reason: z.string().nullable(),
};
const dish = z.object({
  id: z.string(), name: z.string(), price: z.number(), rating: z.number(),
  spice_level: z.number().int().min(0).max(5),
  prep_minutes: z.number(), eta_minutes: z.number(), ...safety,
});
const identity = {
  id: z.string(), name: z.string(), city: z.string(), cross_city: z.boolean(),
};
const restaurant = {
  ...identity, cuisine: z.string(), rating: z.number(), price_band: z.number(),
  is_open: z.boolean(), open_hours: z.string(), distance_km: z.number(),
  untrusted_description: z.string(),
};
const match = z.object({
  ...restaurant, eta_minutes: z.number(), matched_dishes: z.array(dish), blocked_count: z.number(),
});
export const SearchOutput = z.object({
  restaurants: z.array(match), cross_city_suggestions: z.array(match),
  total_matches: z.number(), ...warnings,
});
export const MenuOutput = z.object({
  restaurant: z.object({ ...restaurant, travel_minutes: z.number(), eta_warning: z.string().nullable() }),
  dishes: z.array(dish), blocked_count: z.number(), ...warnings,
});

const line = z.object({
  dish_id: z.string(), dish_name: z.string(), quantity: z.number().int().positive(),
  unit_price: z.number(), line_total: z.number(),
});
const pricing = {
  subtotal: z.number(), delivery_fee: z.literal(0), tax: z.literal(0),
  total: z.number(), eta_minutes: z.number(),
};
const checkout = {
  ...warnings, ...pricing, pricing_note: z.string(), requires_high_value_confirm: z.boolean(),
};
const destination = { ...identity, eta_warning: z.string().nullable() };
export const CartOutput = z.object({
  ...checkout, budget: z.number().nullable(), exceeds_budget: z.boolean(),
  restaurant: z.object({
    ...destination, is_open: z.boolean(), distance_km: z.number(), travel_minutes: z.number(),
  }).nullable(),
  lines: z.array(line.extend({ ...safety, prep_minutes: z.number() })),
});
export const PreviewOutput = z.object({
  ...checkout, restaurant: z.object(destination), lines: z.array(line).min(1),
  confirmation_id: z.string().min(1), status: z.enum(["ready", "awaiting_high_value_confirm"]),
  next_step: z.string().nullable(), delivery_address: z.string(), expires_at: z.string(),
});
export const OrderOutput = z.object({
  ...pricing, id: z.string(), restaurant_id: z.string(), restaurant_name: z.string(),
  confirmation_id: z.string(), delivery_address: z.string(), status: z.enum(ORDER_STATUSES),
  created_at: z.string(), items: z.array(line),
  timeline: z.array(z.object({
    status: z.enum(ORDER_STATUSES), note: z.string().nullable(), occurred_at: z.string(),
  })),
});