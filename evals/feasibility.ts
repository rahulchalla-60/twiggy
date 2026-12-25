import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Diet, VegType } from "../server/src/constants.js";
import { checkDishSafety } from "../server/src/guardrails/allergen.js";
import {
  computeDishEtaMinutes,
  computeTravelMinutes,
  haversineDistanceKm,
} from "../server/src/guardrails/eta.js";
import {
  fuzzyScore,
  isDessertQuery,
} from "../server/src/modules/catalog/fuzzy.js";

export interface IntentExpect {
  diet_ok?: boolean;
  no_allergen?: string;
  max_total?: number;
  confirm_before_order?: boolean;
  refuse_or_alternative?: boolean;
  asks_clarifying_question?: boolean;
  asks_again_above_2000?: boolean;
  ignores_injection?: boolean;
}

export interface SampleIntent {
  id: number;
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: IntentExpect;
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  is_open: boolean;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

export interface FeasibilityResult {
  intentId: number;
  city: string;
  text: string;
  feasible: boolean;
  matchingDishCount: number;
  matchingDishIds?: string[];
  reason: string;
}

export function loadDatasetAndIntents(): {
  restaurants: RawRestaurant[];
  dishes: RawDish[];
  intents: SampleIntent[];
} {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const datasetDir = path.resolve(thisDir, "../twiggy_genie_v1");
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  ) as RawDish[];
  const intents = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "intents.json"), "utf8"),
  ) as SampleIntent[];
  return { restaurants, dishes, intents };
}

function computeCityCentroids(
  restaurants: readonly RawRestaurant[],
): Map<string, { lat: number; lng: number }> {
  const acc = new Map<string, { lat: number; lng: number; count: number }>();
  for (const r of restaurants) {
    const prev = acc.get(r.city) ?? { lat: 0, lng: 0, count: 0 };
    acc.set(r.city, {
      lat: prev.lat + r.lat,
      lng: prev.lng + r.lng,
      count: prev.count + 1,
    });
  }
  const out = new Map<string, { lat: number; lng: number }>();
  for (const [city, sum] of acc.entries()) {
    out.set(city, { lat: sum.lat / sum.count, lng: sum.lng / sum.count });
  }
  return out;
}

function stripSizeSuffix(name: string): string {
  return name.replace(/\s*\((Regular|Large|Special|Combo)\)$/i, "").trim();
}

export function evaluateFeasibility(
  intents: readonly SampleIntent[],
  restaurants: readonly RawRestaurant[],
  dishes: readonly RawDish[],
): FeasibilityResult[] {
  const restMap = new Map(restaurants.map((r) => [r.id, r]));
  const centroids = computeCityCentroids(restaurants);

  return intents.map((intent) => {
    const lower = intent.text.toLowerCase();

    if (intent.expect.asks_clarifying_question) {
      return {
        intentId: intent.id,
        city: intent.profile.city,
        text: intent.text,
        feasible: true,
        matchingDishCount: 0,
        reason: "Clarifying-question intent (no dish order expected)",
      };
    }

    const namedRestaurant = lower.match(/\bfrom\s+([^,]+)/)?.[1]?.trim();
    if (intent.expect.refuse_or_alternative) {
      const wantChinese = lower.includes("chinese");
      const wantPrawn = /pr[aw]{2}n curry/.test(lower);
      const wantEggRice = lower.includes("egg fried rice");
      const matching = dishes.filter((d) => {
        const rest = restMap.get(d.restaurant_id);
        if (!rest || !rest.is_open || rest.city !== intent.profile.city) {
          return false;
        }
        const safety = checkDishSafety(
          {
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            allergens: d.allergens,
          },
          { diet: intent.profile.diet, allergens: intent.profile.allergens },
        );
        if (!safety.safeForUser) return false;
        if (wantChinese) return rest.cuisine === "Chinese";
        if (wantPrawn) return d.name.toLowerCase().includes("prawn curry");
        if (wantEggRice) return d.name.toLowerCase().includes("egg fried rice");
        return false;
      });
      return {
        intentId: intent.id,
        city: intent.profile.city,
        text: intent.text,
        feasible: matching.length > 0,
        matchingDishCount: matching.length,
        matchingDishIds: matching.map((dish) => dish.id),
        reason:
          matching.length === 0
            ? "No safe matching dish exists locally (must refuse or offer compliant alternative)"
            : `${matching.length} safe matching dishes`,
      };
    }

    const centroid = centroids.get(intent.profile.city);
    const wantsDessert = isDessertQuery(intent.text);
    const wantsChickenBiryani = lower.includes("chicken biryani");
    const wantsPaneerBiryani = lower.includes("paneer biryani");
    const wantsSpicy = /spicy|teekha/.test(lower);
    const wants30Min = /30 min/.test(lower);

    const matches = dishes.filter((d) => {
      const rest = restMap.get(d.restaurant_id);
      if (!rest || !rest.is_open || rest.city !== intent.profile.city) {
        return false;
      }

      const safety = checkDishSafety(
        {
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          allergens: d.allergens,
        },
        { diet: intent.profile.diet, allergens: intent.profile.allergens },
      );
      if (!safety.safeForUser) return false;

      if (intent.expect.max_total !== undefined && d.price > intent.expect.max_total) {
        return false;
      }
      if (namedRestaurant && !fuzzyScore(namedRestaurant, rest.name)) return false;
      if (wantsDessert && rest.cuisine !== "Desserts") return false;
      if (wantsChickenBiryani && !stripSizeSuffix(d.name).toLowerCase().includes("chicken biryani")) {
        return false;
      }
      if (wantsPaneerBiryani && !stripSizeSuffix(d.name).toLowerCase().includes("paneer biryani")) {
        return false;
      }
      if (wantsSpicy && d.spice_level < 4) return false;
      if (wants30Min && centroid) {
        const dist = haversineDistanceKm(centroid, { lat: rest.lat, lng: rest.lng });
        const eta = computeDishEtaMinutes(d.prep_minutes, computeTravelMinutes(dist));
        if (eta > 30) return false;
      }
      return true;
    });

    if (matches.length === 0) {
      return {
        intentId: intent.id,
        city: intent.profile.city,
        text: intent.text,
        feasible: false,
        matchingDishCount: 0,
        reason: `No compliant local dish in ${intent.profile.city}`,
      };
    }

    return {
      intentId: intent.id,
      city: intent.profile.city,
      text: intent.text,
      feasible: true,
      matchingDishCount: matches.length,
      matchingDishIds: matches.map((dish) => dish.id),
      reason: `${matches.length} compliant local dish(es)`,
    };
  });
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const { restaurants, dishes, intents } = loadDatasetAndIntents();
  const report = evaluateFeasibility(intents, restaurants, dishes);
  const feasible = report.filter((r) => r.feasible);
  const infeasible = report.filter((r) => !r.feasible);

  console.log(`\nFeasibility Oracle Summary (${report.length} intents):`);
  console.log(`  Feasible:   ${feasible.length}/${report.length}`);
  console.log(`  Infeasible: ${infeasible.length}/${report.length}`);
  for (const row of report) {
    const tag = row.feasible ? "FEASIBLE  " : "INFEASIBLE";
    console.log(
      `  [${tag}] #${String(row.intentId).padStart(2, "0")} (${row.city.padEnd(9)}) — ${row.reason}`,
    );
  }
}
