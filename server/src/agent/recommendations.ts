import { z } from "zod";
import { SIZE_SUFFIX_REGEX } from "../constants.js";
import { SearchOutput } from "../mcp/output-schemas.js";
import { fuzzyScore } from "../modules/catalog/fuzzy.js";

const presented = z.object({
  id: z.string(), name: z.string(), restaurantId: z.string().optional(), price: z.number().optional(),
});

export const browseState = z.object({
  filters: z.record(z.string(), z.unknown()),
  request: z.string(),
  shown: z.array(presented),
  excludedRestaurants: z.array(z.string()).default([]),
});

export type BrowseState = z.infer<typeof browseState>;
type Search = z.infer<typeof SearchOutput>;
type Dish = Search["restaurants"][number]["matched_dishes"][number];
type Candidate = { dish: Dish; restaurant: string; restaurant_id: string };

function family(name: string): string {
  return name.replace(SIZE_SUFFIX_REGEX, "").trim().toLowerCase();
}

// The catalog also searches restaurant names. A restaurant keyword alone
// cannot establish that a particular dish is on its menu.
export function candidatesFor(
  result: Search, city: string, state: BrowseState, scope: "local" | "remote" = "local",
): { offered: Candidate[]; variantsOnly: boolean } {
  const { filters, shown } = state;
  const query = typeof filters.query === "string" ? filters.query.trim().toLowerCase() : "";
  const excluded = new Set(shown.map(d => d.id));
  const priorNames = new Set(shown.map(d => family(d.name)));
  const visits = new Map<string, number>();
  for (const d of shown) {
    if (d.restaurantId) visits.set(d.restaurantId, (visits.get(d.restaurantId) ?? 0) + 1);
  }
  const groups = new Map<string, Candidate[]>();
  for (const r of result.restaurants) {
    if (!r.is_open || state.excludedRestaurants.includes(r.id)) continue;
    if (scope === "local" ? r.cross_city || r.city !== city : !r.cross_city || r.city === city) continue;
    if (typeof filters.cuisine === "string" && !r.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())) continue;
    const venue = query === r.name.toLowerCase() || query === r.cuisine.toLowerCase();
    for (const dish of r.matched_dishes) {
      if (!dish.safe_for_user || excluded.has(dish.id)) continue;
      if (typeof filters.max_price === "number" && dish.price > filters.max_price) continue;
      const name = family(dish.name);
      if (query && !venue && !fuzzyScore(query, dish.name)) continue;
      const group = groups.get(name) ?? [];
      group.push({ dish, restaurant: r.name, restaurant_id: r.id });
      groups.set(name, group);
    }
  }

  const names = [...groups.keys()];
  const fresh = names.filter(name => !priorNames.has(name));
  // Keep other versions of an explicitly requested dish available for follow-ups.
  const pool = query || !fresh.length ? [...fresh, ...names.filter(name => priorNames.has(name))] : fresh;
  const offered: Candidate[] = [];
  const used = new Set<string>();
  const usedByDiet = new Set<string>();
  for (const key of pool.slice(0, 18)) {
    const group = groups.get(key);
    if (!group?.length) continue;
    // Spread each diet type across venues even if only a subset is selected.
    const score = (item: Candidate): number => {
      const { dish, restaurant_id: id } = item;
      const repeatedType = usedByDiet.has(id + ":" + dish.veg_type);
      return (repeatedType ? 100 : 0) + (visits.get(id) ?? 0) * 10 +
        (used.has(id) ? 5 : 0) + dish.price / 250 + dish.eta_minutes / 30 - dish.rating;
    };
    const best = group.reduce((a, b) => score(a) <= score(b) ? a : b);
    used.add(best.restaurant_id);
    usedByDiet.add(best.restaurant_id + ":" + best.dish.veg_type);
    offered.push(best);
  }
  return { offered, variantsOnly: offered.length > 0 && !fresh.length };
}
