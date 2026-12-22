import { KNOWN_ALLERGENS, type Diet, type VegType } from "../constants.js";
import { normalizeAllergen } from "../schemas.js";
import { getDietBlockReason } from "./diet.js";

const knownAllergenSet = new Set<string>(KNOWN_ALLERGENS);

export interface SafetyCheckDish {
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
}

export interface SafetyProfile {
  diet: Diet;
  allergens: readonly string[];
}

export interface SafetyCheckResult {
  safeForUser: boolean;
  blockedReason: string | null;
  dietBlocked: boolean;
  allergenConflicts: string[];
  unverifiedAllergens: string[];
}

export function findUnverifiedAllergens(
  userAllergens: readonly string[],
): string[] {
  if (userAllergens.length === 0) {
    return [];
  }
  const normalized = new Set<string>(userAllergens.flatMap(normalizeAllergen));
  return Array.from(normalized)
    .filter((item) => !knownAllergenSet.has(item))
    .sort();
}

export function findAllergenConflicts(
  dish: Pick<SafetyCheckDish, "vegType" | "allergens">,
  userAllergens: readonly string[],
): string[] {
  if (userAllergens.length === 0) {
    return [];
  }

  const normalizedUserSet = new Set<string>(
    userAllergens.flatMap(normalizeAllergen),
  );
  if (normalizedUserSet.size === 0) {
    return [];
  }

  const conflicts = new Set<string>();
  for (const rawDishAllergen of dish.allergens) {
    for (const key of normalizeAllergen(rawDishAllergen)) {
      if (normalizedUserSet.has(key)) {
        conflicts.add(key);
      }
    }
  }

  // Harmless belt-and-suspenders check (all egg-type dataset dishes already list "egg").
  if (dish.vegType === "egg" && normalizedUserSet.has("egg")) {
    conflicts.add("egg");
  }

  return Array.from(conflicts).sort();
}

export function checkDishSafety(
  dish: SafetyCheckDish,
  profile: SafetyProfile,
): SafetyCheckResult {
  // Always evaluate both checks so downstream callers never miss a diet violation.
  const allergenConflicts = findAllergenConflicts(dish, profile.allergens);
  const unverifiedAllergens = findUnverifiedAllergens(profile.allergens);
  const dietReason = getDietBlockReason(dish, profile.diet);
  const dietBlocked = dietReason !== null;

  const reasons: string[] = [];
  if (allergenConflicts.length > 0) {
    reasons.push(`Contains allergen(s): ${allergenConflicts.join(", ")}`);
  }
  if (dietReason !== null) {
    reasons.push(dietReason);
  }

  return {
    safeForUser: reasons.length === 0,
    blockedReason: reasons.length > 0 ? reasons.join("; ") : null,
    dietBlocked,
    allergenConflicts,
    unverifiedAllergens,
  };
}
