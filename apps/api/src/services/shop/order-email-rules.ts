import { createHash } from "node:crypto";
import { DEFAULT_ORDER_EMAILS, type Site } from "../../domains/agency/index.js";

/** One email about a paid order. `to` is an address of the shop, or the order's own buyer. */
export type OrderEmailRule = {
  id: string; label: string; event: "order.paid"; fields: ["orderNumber"];
  action: { type: "order-email"; to: string };
};

/**
 * What a sale sends, as rules beside the agency's own. IDs start with `@`, which
 * the agency's can't. Every address has a rule, so a refused one never repeats
 * the others. Only the order number is queued: the email is written from the
 * saved order when it goes out.
 */
export function orderEmailRules({ config, shop }: Pick<Site, "config" | "shop">): OrderEmailRule[] {
  if (!shop) return [];
  const { alert, confirmation } = config?.orderEmails ?? DEFAULT_ORDER_EMAILS;
  const rule = (id: string, label: string, to: string): OrderEmailRule =>
    ({ id, label, event: "order.paid", fields: ["orderNumber"], action: { type: "order-email", to } });
  return [
    ...(confirmation.on ? [rule("@confirmation", "Order confirmation", "@customer")] : []),
    ...(alert.on ? alert.recipients.map((to) =>
      rule("@alert/" + createHash("sha256").update(to).digest("hex").slice(0, 16), "New order alert", to)) : [])
  ];
}
