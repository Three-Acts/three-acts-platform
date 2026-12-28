import { MAX_CART_LINES, MAX_CART_QUANTITY, type Cart, type CartLine } from "./models.js";

export type CartMutation =
  | ({ type: "add"; maxQuantity?: number } & CartLine)
  | { type: "setQuantity"; slug: string; quantity: number }
  | { type: "remove"; slug: string }
  | { type: "clear" }
  | { type: "setDiscountCode"; code: string | undefined; expected?: Cart; signal?: AbortSignal }
  | { type: "replace"; cart: Cart; expected: Cart; beforeCommit?: () => Promise<boolean> };

export type CartMutationResult = { ok: boolean; reason?: "stock" | "line-limit" | "conflict" | "temporary" | "identity" };

export const HISTORY_LENGTH = 32;
const EPOCH = new Date(0).toISOString();

/** Revisions are local metadata, never part of the lines sent to the quote endpoint. */
export type Snapshot = {
  cart: Cart;
  lineRevisions: Record<string, string>;
  history: string[];
};

export type Edit = {
  mutation: CartMutation;
  id: string;
  parent: string;
  previousLine?: string;
  restoredRevisions?: Record<string, string>;
};

export function lineRevision(snapshot: Snapshot, slug: string): string | undefined {
  return Object.hasOwn(snapshot.lineRevisions, slug) ? snapshot.lineRevisions[slug] : undefined;
}

function quantity(value: number): number {
  return Number.isFinite(value) ? Math.min(MAX_CART_QUANTITY, Math.max(1, Math.round(value))) : 1;
}

function identity(line: CartLine) {
  return {
    ...(typeof line.productId === "string" ? { productId: line.productId } : {}),
    ...(typeof line.sku === "string" ? { sku: line.sku } : {})
  };
}

function sameProduct(a: CartLine, b: CartLine) {
  return a.slug === b.slug && a.productId === b.productId && a.sku === b.sku;
}

export function parseCart(raw: string | null): Snapshot {
  let value: Partial<Cart & Snapshot & { version: number }> | undefined;
  try {
    value = raw ? JSON.parse(raw) : undefined;
  } catch {
    // A malformed or unsupported record is treated as an empty basket.
  }
  if (value?.version !== 1 || !Array.isArray(value.lines)) {
    return { cart: { lines: [], updatedAt: EPOCH }, lineRevisions: {}, history: ["empty"] };
  }
  const lines = value.lines.filter((line) => typeof line?.slug === "string" && typeof line.quantity === "number")
    .map((line) => ({ slug: line.slug, quantity: quantity(line.quantity), ...identity(line) }));
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : EPOCH;
  const cart: Cart = { lines, updatedAt };
  if (typeof value.discountCode === "string" && value.discountCode) cart.discountCode = value.discountCode;
  const history = Array.isArray(value.history) ? value.history.filter((id) => typeof id === "string").slice(-HISTORY_LENGTH) : [];
  const legacy = "legacy:" + updatedAt;
  const lineRevisions = Object.fromEntries(lines.map(({ slug }) => {
    const revision = value?.lineRevisions?.[slug];
    return [slug, typeof revision === "string" ? revision : legacy];
  }));
  return { cart, lineRevisions, history: history.length ? history : [legacy] };
}

export function matches(cart: Cart, expected: Cart): boolean {
  return cart.updatedAt === expected.updatedAt && cart.discountCode === expected.discountCode &&
    cart.lines.length === expected.lines.length && cart.lines.every((line, i) =>
      sameProduct(line, expected.lines[i]) && expected.lines[i].quantity === line.quantity);
}

export function applyEdit(snapshot: Snapshot, edit: Edit): Snapshot | "stock" | "line-limit" | "conflict" | "identity" {
  const { mutation, id, previousLine, restoredRevisions } = edit;
  const { cart } = snapshot;
  // Two sequential edits can land in the same millisecond. Ignore invalid stored timestamps.
  const timestamp = new Date(Math.max(Date.now(), Date.parse(cart.updatedAt) + 1));
  const updatedAt = Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : new Date().toISOString();
  const next: Cart = { ...cart, updatedAt };
  if ("expected" in mutation && mutation.expected && !matches(cart, mutation.expected)) return "conflict";
  switch (mutation.type) {
    case "replace":
      if (mutation.cart.lines.length > MAX_CART_LINES) return "line-limit";
      if (mutation.cart.lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_CART_QUANTITY)) return "stock";
      if (new Set(mutation.cart.lines.map((line) => line.slug)).size !== mutation.cart.lines.length) return "conflict";
      next.lines = mutation.cart.lines;
      next.updatedAt = mutation.cart.updatedAt;
      if (mutation.cart.discountCode) next.discountCode = mutation.cart.discountCode;
      else delete next.discountCode;
      break;
    case "clear":
      if (edit.parent !== snapshot.history.at(-1)) return "conflict";
      next.lines = [];
      delete next.discountCode;
      break;
    case "setDiscountCode":
      if (mutation.code) next.discountCode = mutation.code;
      else delete next.discountCode;
      break;
    default: {
      const { slug } = mutation;
      const current = cart.lines.find((line) => line.slug === slug);
      if (mutation.type !== "add" && previousLine !== lineRevision(snapshot, slug)) return "conflict";
      if (mutation.type === "remove" || (mutation.type === "setQuantity" && mutation.quantity <= 0)) {
        next.lines = cart.lines.filter((line) => line.slug !== slug);
        break;
      }
      if (!current && cart.lines.length >= MAX_CART_LINES) return "line-limit";
      const units = mutation.type === "add" ? (current?.quantity ?? 0) + quantity(mutation.quantity) : mutation.quantity;
      if (mutation.type === "add" && mutation.maxQuantity !== undefined &&
          !(units <= Math.min(MAX_CART_QUANTITY, mutation.maxQuantity))) return "stock";
      if (mutation.type === "add" && current && !sameProduct(current, mutation)) return "identity";
      const replacement: CartLine = { slug, quantity: quantity(units), ...identity(current ?? mutation) };
      next.lines = current ? cart.lines.map((line) => line.slug === slug ? replacement : line) : [...cart.lines, replacement];
    }
  }
  const previousLines = new Map(cart.lines.map((line) => [line.slug, line]));
  const lineRevisions = Object.fromEntries(next.lines.map((line) => {
    const { slug } = line;
    const previous = previousLines.get(slug);
    const retained = previous && previous.quantity === line.quantity && sameProduct(previous, line) ? lineRevision(snapshot, slug) : undefined;
    const restored = restoredRevisions?.[slug];
    return [slug, typeof restored === "string" ? restored : retained ?? id];
  }));
  return { cart: next, lineRevisions, history: [...snapshot.history, id].slice(-HISTORY_LENGTH) };
}
