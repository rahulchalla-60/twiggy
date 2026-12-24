import type {
  AppMeta,
  CartView,
  City,
  Diet,
  OrderDetail,
  OrderPreview,
  OrderSummaryRow,
  UserProfile,
} from "./types";

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { "content-type": "application/json" } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { message: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof json.code === "string" ? json.code : "ERROR",
      typeof json.message === "string"
        ? json.message
        : `Request failed (HTTP ${res.status})`,
    );
  }

  return json as T;
}

export interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Reads an authenticated SSE stream using fetch() + ReadableStream.
 * Never uses EventSource because EventSource cannot attach Authorization headers,
 * and bearer tokens must never go in URLs or query strings.
 */
export async function streamSse(
  path: string,
  options: {
    method: "GET" | "POST";
    body?: Record<string, unknown>;
    token: string;
    signal?: AbortSignal;
    onEvent: (event: SseEvent) => void;
  },
): Promise<void> {
  const res = await fetch(path, {
    method: options.method,
    headers: {
      accept: "text/event-stream",
      authorization: `Bearer ${options.token}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let code = "ERROR";
    let message = `Stream failed (HTTP ${res.status})`;
    try {
      const parsed = JSON.parse(text) as { code?: string; message?: string };
      if (parsed.code) code = parsed.code;
      if (parsed.message) message = parsed.message;
    } catch {
      // Keep fallback message
    }
    throw new ApiError(res.status, code, message);
  }

  if (!res.body) {
    throw new Error("ReadableStream not supported by browser.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      let eventName = "message";
      const dataLines: string[] = [];

      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length === 0) continue;
      const rawData = dataLines.join("\n");
      try {
        const data = JSON.parse(rawData) as Record<string, unknown>;
        options.onEvent({ event: eventName, data });
      } catch {
        // Ignore malformed SSE event chunks
      }
    }
  }
}

export async function fetchMeta(): Promise<AppMeta> {
  return requestJson<AppMeta>("/api/meta");
}

export async function signup(payload: {
  email: string;
  password: string;
  address: string;
  city: City;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}): Promise<{ token: string; user: UserProfile }> {
  return requestJson("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: UserProfile }> {
  return requestJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function createDemoToken(): Promise<{
  token: string;
  user_id: string;
  unverified_allergens: string[];
}> {
  return requestJson("/api/eval/token", {
    method: "POST",
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });
}

export async function fetchProfile(
  token: string,
): Promise<{ user: UserProfile; unverified_allergens: string[] }> {
  return requestJson("/api/profile", {}, token);
}

export async function fetchCart(token: string): Promise<CartView> {
  return requestJson("/api/cart", {}, token);
}

export async function updateCartItem(
  token: string,
  payload: { dish_id: string; quantity: number; mode?: "add" | "set" },
): Promise<CartView> {
  return requestJson(
    "/api/cart/items",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    token,
  );
}

export async function previewOrderApi(
  token: string,
  confirmHighValueFor?: string,
): Promise<OrderPreview> {
  return requestJson(
    "/api/orders/preview",
    {
      method: "POST",
      body: JSON.stringify(
        confirmHighValueFor
          ? { confirm_high_value_for: confirmHighValueFor }
          : {},
      ),
    },
    token,
  );
}

export async function fetchOrders(
  token: string,
): Promise<{ orders: OrderSummaryRow[] }> {
  return requestJson("/api/orders", {}, token);
}

export async function fetchOrderDetail(
  token: string,
  orderId: string,
): Promise<OrderDetail> {
  return requestJson(`/api/orders/${orderId}`, {}, token);
}

export async function cancelOrderApi(
  token: string,
  orderId: string,
): Promise<OrderDetail> {
  return requestJson(`/api/orders/${orderId}/cancel`, { method: "POST" }, token);
}
