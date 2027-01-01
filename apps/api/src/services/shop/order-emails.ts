import { z } from "zod";
import { DEFAULT_ORDER_EMAILS } from "../../domains/agency/index.js";
import { parseOrderItems } from "../../domains/ecommerce/index.js";
import { alertEmail, confirmationEmail, type EmailedOrder } from "../../domains/ecommerce/order-email.js";
import { siteReplyAddress } from "../agency/site-config.js";
import { listPublishedRecords } from "../cms/service.js";
import { sendSiteEmail } from "../email.js";
import { sourceAddress } from "../forms/inbox-address.js";
import { getServiceClient } from "../supabase.js";
import { currentSite } from "../workspaces.js";

const COLUMNS = "id,order_number,customer_name,customer_email,customer_phone,items,currency,subtotal,discount_total,discount_code," +
  "shipping_total,tax_total,total,shipping_name,shipping_address,shipping_city,shipping_postal_code,shipping_country,billing_name,notes";

const text = z.string().nullish().transform((value) => value?.trim() ?? "");
const amount = z.coerce.number();
const row = z.object({
  id: z.string(), order_number: z.string(), currency: z.string().regex(/^[A-Z]{3}$/), items: z.unknown(),
  customer_name: text, customer_email: text, customer_phone: text, discount_code: text, notes: text, billing_name: text,
  shipping_name: text, shipping_address: text, shipping_city: text, shipping_postal_code: text, shipping_country: text,
  subtotal: amount, discount_total: amount, shipping_total: amount, tax_total: amount, total: amount
});

function countryName(code: string): string {
  return /^[A-Z]{2}$/.test(code) ? new Intl.DisplayNames("en", { type: "region" }).of(code) ?? code : code;
}

async function savedOrder(orderNumber: unknown): Promise<{ id: string; order: EmailedOrder } | undefined> {
  const client = getServiceClient();
  if (!client || typeof orderNumber !== "string") return;
  const { data, error } = await client.from("orders").select(COLUMNS).eq("order_number", orderNumber).maybeSingle();
  if (error) throw new Error("The order couldn't be read.");
  if (!data) return;
  const saved = row.parse(data);
  // Only an order the buyer collects has a billing address and no delivery address.
  const collected = Boolean(saved.billing_name) && !saved.shipping_address;
  return { id: saved.id, order: {
    number: saved.order_number,
    buyer: { name: saved.customer_name, email: saved.customer_email, phone: saved.customer_phone },
    items: parseOrderItems(saved.items).map(({ lineTotal, quantity, sku, title, unitPrice }) => ({ title, sku, quantity, price: unitPrice, total: lineTotal })),
    currency: saved.currency, subtotal: saved.subtotal, discount: saved.discount_total, discountCode: saved.discount_code,
    delivery: saved.shipping_total, vat: saved.tax_total, total: saved.total,
    // Checkout asks for a separate billing address when it delivers. A shop that only has a fee doesn't ask.
    delivers: !collected && (Boolean(saved.billing_name) || saved.shipping_total > 0),
    collected,
    address: collected ? [] : [
      saved.shipping_name, saved.shipping_address,
      [saved.shipping_city, saved.shipping_postal_code].filter(Boolean).join(", "), countryName(saved.shipping_country)
    ].filter(Boolean),
    notes: saved.notes
  } };
}

/** The name the website itself goes by. The agency's list may hold another, such as "Website". */
async function shopName(): Promise<string> {
  const { records } = await listPublishedRecords("site-settings", { limit: 1 }).catch(() => ({ records: [] }));
  const { siteName } = records[0]?.values ?? {};
  return (typeof siteName === "string" && siteName.trim()) || currentSite()?.name || "the shop";
}

/**
 * Sends one email about a paid order, to the buyer or to an address of the
 * shop. Not part of any form's limit: a payment stands behind every one.
 * Throws when it's worth another try.
 */
export async function sendOrderEmail(id: string, orderNumber: unknown, to: string): Promise<"delivered" | "retry" | "blocked"> {
  const found = await savedOrder(orderNumber);
  if (!found) return "blocked";
  const { order } = found;
  const site = currentSite();
  const shop = { name: await shopName(), url: site?.siteUrl };
  const buyer = z.email().safeParse(order.buyer.email).data;
  const common = {
    fromName: shop.name, idempotencyKey: "source/" + id,
    // Gmail stacks emails with the same subject. This keeps each order apart, and stays the same on a retry.
    headers: { "X-Entity-Ref-ID": id }
  };
  if (to === "@customer") {
    if (!buyer) return "blocked";
    const { message, replyTo = siteReplyAddress(site?.config) } = (site?.config?.orderEmails ?? DEFAULT_ORDER_EMAILS).confirmation;
    const mail = confirmationEmail(shop, order, { message, replies: Boolean(replyTo) });
    return await sendSiteEmail({ to: buyer, replyTo, ...mail, ...common }, 6000) === "email" ? "delivered" : "retry";
  }
  const orders = await sourceAddress(to, "orders", "#ecommerce/orders/");
  const mail = alertEmail(shop, order, orders && orders + encodeURIComponent(found.id));
  return await sendSiteEmail({ to, replyTo: buyer, ...mail, ...common }, 6000) === "email" ? "delivered" : "retry";
}
