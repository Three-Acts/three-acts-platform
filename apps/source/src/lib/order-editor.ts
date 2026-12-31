import { isProviderBackedOrder, providerOrderFulfillmentOptions, type CmsField, type CmsRecord } from "../cms/types";
import type { OrderLineItem } from "@three-acts/sdk/commerce";

export function canDeleteEditorRecord(collectionId: string | null, record: CmsRecord | null): boolean {
  return !record || !isProviderBackedOrder(collectionId ?? "", record.values);
}

export function orderRefundSummary(record: CmsRecord | null): string | undefined {
  if (!record) return;
  const { total, refundedTotal, currency } = record.values;
  if (typeof refundedTotal !== "number" || refundedTotal <= 0 || typeof total !== "number") return;
  return `Net paid ${currency} ${(total - refundedTotal).toFixed(2)}. Set by the payment provider.`;
}

/** Paid in the provider's test mode, so no money was taken. */
export function isTestPayment(collectionId: string, record: Pick<CmsRecord, "values"> | null): boolean {
  return collectionId === "orders" && record?.values.testPayment === true;
}

export type OrderLine = Pick<OrderLineItem, "title" | "sku" | "quantity" | "unitPrice" | "lineTotal" | "currency">;

/** What an order holds, or null for anything that isn't the list checkout writes. That is shown as it is stored. */
export function orderLines(value: unknown): OrderLine[] | null {
  try {
    const lines: unknown = JSON.parse(String(value ?? ""));
    const isLine = (line: Partial<OrderLine> | null) => Boolean(line) && typeof line!.title === "string"
      && [line!.quantity, line!.unitPrice, line!.lineTotal].every((number) => typeof number === "number");
    return Array.isArray(lines) && lines.length && lines.every(isLine) ? lines as OrderLine[] : null;
  } catch {
    return null;
  }
}

/** How a physical order reaches the buyer, or null for a digital one. Only a physical order has a billing address of its own. */
export function orderFulfilment(record: Pick<CmsRecord, "values"> | null): "delivery" | "collection" | null {
  if (!record?.values.billingName) return null;
  return record.values.shippingAddress ? "delivery" : "collection";
}

const deliveryKeys = ["shippingName", "shippingAddress", "shippingCity", "shippingPostalCode", "shippingCountry"];

/** The API owns which fulfilment changes an editor can make after payment. */
export function orderEditorFields(
  collectionId: string, fields: CmsField[], savedOrderStatus?: string, refundSummary?: string, fulfilment: "delivery" | "collection" | null = null, testPayment = false
): CmsField[] {
  if (collectionId === "customers") {
    return fields.map((field) => field.key === "totalOrders" || field.key === "lifetimeValue"
      ? { ...field, helpText: [field.helpText, "Test payments aren’t counted."].filter(Boolean).join(" ") } : field);
  }
  if (collectionId !== "orders") return fields;
  // The editor opens a test payment with a Payment section that says so and holds its reference.
  const shownAbove = testPayment ? ["testPayment", "paymentAttemptId"] : ["testPayment"];
  const visible = fields.filter(({ key }) => !shownAbove.includes(key) && !key.startsWith("billing") && (!fulfilment || !deliveryKeys.includes(key)) &&
    (fulfilment !== "collection" || key !== "trackingNumber"))
    .map((field) => testPayment ? { ...field, editorSection: "Order" } : field);
  if (fulfilment === "collection") {
    // First, so nobody packs the order for a courier before reading it.
    const field = fields.find(({ key }) => key === "shippingName");
    if (field) visible.unshift({ ...field, label: "Delivery", editorSection: "Collection", readOnly: true, helpText: "The buyer collects this order. Don’t ship it." });
  }
  if (fulfilment) {
    for (const key of fulfilment === "delivery" ? deliveryKeys : []) {
      const field = fields.find((item) => item.key === key);
      if (field) visible.push({ ...field, editorSection: "Delivery address", readOnly: savedOrderStatus !== undefined || field.readOnly });
    }
    for (const field of fields) {
      if (field.key.startsWith("billing")) visible.push({ ...field, editorSection: "Billing address" });
    }
  }
  if (savedOrderStatus === undefined) return visible.filter(({ key }) => key !== "paymentAttemptId" && key !== "refundedTotal");

  const allowed = providerOrderFulfillmentOptions(savedOrderStatus);
  return visible.filter(field => field.key !== "refundedTotal" || refundSummary).map((field) => {
    if (field.key === "refundedTotal") {
      return { ...field, readOnly: true, helpText: refundSummary };
    }
    if (field.key === "paymentStatus") {
      return { ...field, readOnly: true, helpText: "Set by the payment provider." };
    }
    if (field.key === "status" && field.type === "select") {
      const options = field.options.filter((option) => allowed.includes(option.value));
      return options.length > 1 ? { ...field, options } : { ...field, readOnly: true };
    }
    return field;
  });
}
