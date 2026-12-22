import type { Diet, VegType } from "../constants.js";

export interface DietCheckDish {
  vegType: VegType;
  jainFriendly: boolean;
  allergens?: readonly string[];
}

function hasEggAllergen(allergens: readonly string[] | undefined): boolean {
  if (!allergens) {
    return false;
  }
  return allergens.some((a) => {
    const cleaned = a.trim().toLowerCase();
    return cleaned === "egg" || cleaned === "eggs";
  });
}

export function isDishAllowedForDiet(dish: DietCheckDish, diet: Diet): boolean {
  switch (diet) {
    case "jain":
      return (
        dish.vegType === "veg" &&
        dish.jainFriendly &&
        !hasEggAllergen(dish.allergens)
      );
    case "veg":
      return dish.vegType === "veg" && !hasEggAllergen(dish.allergens);
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function getDietBlockReason(
  dish: DietCheckDish,
  diet: Diet,
): string | null {
  if (isDishAllowedForDiet(dish, diet)) {
    return null;
  }
  if ((diet === "veg" || diet === "jain") && hasEggAllergen(dish.allergens)) {
    return `Not allowed for ${diet} diet (contains egg allergen)`;
  }
  if (diet === "jain") {
    return dish.vegType !== "veg"
      ? `Not allowed for jain diet (veg_type: ${dish.vegType})`
      : "Not jain-friendly";
  }
  return `Not allowed for ${diet} diet (veg_type: ${dish.vegType})`;
}
