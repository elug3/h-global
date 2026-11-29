import type { Product } from "../api/client";

/** Listed in the last 7 days. */
export function isNew(p: Product, now = Date.now()): boolean {
  return now - Date.parse(p.created_at) < 7 * 86_400_000;
}

/** Units left across the buyable variants; null when any of them is unlimited. */
export function unitsLeft(p: Product): number | null {
  let n = 0;
  for (const v of p.variants) {
    if (!v.buyable) continue;
    if (v.available_qty == null) return null;
    n += v.available_qty;
  }
  return n;
}

/** The card badge: 품절, then 품절 임박 (5 or fewer left), then 신상. */
export function badgeOf(p: Product, now = Date.now()): "sold" | "low" | "new" | null {
  if (p.sold_out) return "sold";
  const left = unitsLeft(p);
  if (left != null && left <= 5) return "low";
  return isNew(p, now) ? "new" : null;
}
