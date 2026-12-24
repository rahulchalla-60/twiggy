export type City =
  | "Bengaluru"
  | "Mumbai"
  | "Delhi"
  | "Hyderabad"
  | "Chennai"
  | "Pune";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export const CITIES: City[] = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];

export const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

export interface UserProfile {
  id: string;
  email: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}

export interface CartLine {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  safe_for_user: boolean;
  blocked_reason: string | null;
}

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
    cross_city: boolean;
    eta_warning: string | null;
  } | null;
  lines: CartLine[];
  subtotal: number;
  delivery_fee: 0;
  tax: 0;
  total: number;
  pricing_note: string;
  eta_minutes: number;
  budget: number | null;
  exceeds_budget: boolean;
  requires_high_value_confirm: boolean;
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface OrderPreview {
  confirmation_id: string;
  status: "ready" | "awaiting_high_value_confirm";
  requires_high_value_confirm: boolean;
  next_step: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cross_city: boolean;
    eta_warning: string | null;
  };
  lines: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: 0;
  tax: 0;
  total: number;
  pricing_note: string;
  delivery_address: string;
  eta_minutes: number;
  expires_at: string;
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface OrderSummaryRow {
  id: string;
  restaurantName: string;
  totalAmount: number;
  status: string;
  createdAt: string;
}

export interface OrderDetail {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  status: string;
  created_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  timeline: Array<{
    status: string;
    note: string | null;
    occurred_at: string;
  }>;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  isError: boolean;
  result?: Record<string, unknown>;
  guardrailCode?: string;
  guardrailMessage?: string;
  guardrailSource?: "backend" | "confirmation_gate";
}

export interface TurnTelemetry {
  model: string;
  steps: number;
  blocked_by_guardrail: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number;
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: ToolTraceEntry[];
  preview?: OrderPreview;
  telemetry?: TurnTelemetry;
  error?: string;
}

export interface AppMeta {
  eval_mode: boolean;
  llm_configured: boolean;
}
