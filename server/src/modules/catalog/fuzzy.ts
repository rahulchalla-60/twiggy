function normalizeForMatch(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[n] ?? 0;
}

/**
 * Returns a match score in [0, 1] (0 = no meaningful match).
 * Handles exact/substring matches, token overlap ("Spice House 7" -> "Spice House 64"),
 * and small typos via Levenshtein similarity.
 */
export function fuzzyScore(query: string, candidate: string): number {
  const q = normalizeForMatch(query);
  const c = normalizeForMatch(candidate);
  if (!q || !c) return 0;

  if (c === q) return 1;
  if (c.includes(q)) return 0.92;

  const qTokens = q.split(" ").filter((t) => t.length > 0);
  const cTokens = c.split(" ").filter((t) => t.length > 0);
  if (qTokens.length === 0 || cTokens.length === 0) return 0;

  let matchedWeight = 0;
  let totalWeight = 0;

  for (const qt of qTokens) {
    // Give alphabetic words slightly more weight than trailing numbers so
    // "Spice House 7" ranks "Spice House 64/94" above "Dosa Junction 7".
    const isNumber = /^\d+$/.test(qt);
    const weight = isNumber ? 0.35 : 1;
    totalWeight += weight;

    let bestTokenScore = 0;
    for (const ct of cTokens) {
      if (ct === qt) {
        bestTokenScore = 1;
        break;
      }
      if (ct.includes(qt) || (qt.length >= 4 && qt.includes(ct))) {
        bestTokenScore = Math.max(bestTokenScore, 0.85);
        continue;
      }
      if (!isNumber && qt.length >= 4 && ct.length >= 4) {
        const dist = levenshtein(qt, ct);
        const maxLen = Math.max(qt.length, ct.length);
        const sim = 1 - dist / maxLen;
        if (sim >= 0.72) {
          bestTokenScore = Math.max(bestTokenScore, sim * 0.85);
        }
      }
    }
    matchedWeight += bestTokenScore * weight;
  }

  const ratio = totalWeight > 0 ? matchedWeight / totalWeight : 0;
  return ratio >= 0.65 ? Math.round(ratio * 1000) / 1000 : 0;
}

export function isDessertQuery(query: string): boolean {
  const q = normalizeForMatch(query);
  return (
    q === "dessert" ||
    q === "desserts" ||
    q === "sweet" ||
    q === "sweets" ||
    q.includes("dessert")
  );
}
