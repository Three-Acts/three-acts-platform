import type { CartSnapshot, SavedCart } from "./api-contract.js";
import { MAX_CART_LINES } from "./models.js";
import type { CartStore } from "./cart-store.js";

export function snapshot(store: CartStore): CartSnapshot {
  const cart = store.getState();
  return {
    cart,
    lineRevisions: Object.fromEntries(cart.lines.map(({ slug }) => [slug, store.getLineRevision(slug)!]))
  };
}

/** Apply only the local changes over a fresh member cart. Distinct line generations are
 * significant even when a shopper removes an item and re-adds the same quantity. */
export function reconcile(base: SavedCart, local: CartSnapshot, latest: SavedCart) {
  const lines = new Map(latest.cart.lines.map((line) => [line.slug, line]));
  const revisions = new Map(Object.entries(latest.lineRevisions));
  const localLines = new Map(local.cart.lines.map((line) => [line.slug, line]));
  const before = new Map(Object.entries(base.lineRevisions));
  let conflict = false;
  let changed = false;
  for (const slug of new Set([...before.keys(), ...localLines.keys()])) {
    const mine = localLines.has(slug) ? local.lineRevisions[slug] : undefined;
    const remote = revisions.get(slug);
    if (mine === before.get(slug) || mine === remote) continue;
    if (remote !== before.get(slug)) conflict = true;
    changed = true;
    if (mine) {
      lines.set(slug, localLines.get(slug)!);
      revisions.set(slug, mine);
    } else {
      lines.delete(slug);
      revisions.delete(slug);
    }
  }
  let discountCode = latest.cart.discountCode;
  if (local.cart.discountCode !== base.cart.discountCode && local.cart.discountCode !== discountCode) {
    if (discountCode !== base.cart.discountCode) conflict = true;
    discountCode = local.cart.discountCode;
    changed = true;
  }
  const proposed: CartSnapshot = {
    cart: { lines: [...lines.values()], updatedAt: local.cart.updatedAt, discountCode },
    lineRevisions: Object.fromEntries(revisions)
  };
  return { proposed, changed, conflict: conflict || lines.size > MAX_CART_LINES };
}
