/**
 * The emails about a paid order, as the buyer and the shop get them. Source
 * shows the same ones as a preview, so nothing here depends on the server.
 * Every amount comes from the saved order. Nothing is priced again.
 */
export type EmailedOrder = {
  number: string;
  buyer: { name: string; email: string; phone: string };
  items: { title: string; sku: string; quantity: number; total: number }[];
  currency: string;
  subtotal: number;
  discount: number;
  discountCode: string;
  delivery: number;
  vat: number;
  total: number;
  /** Whether `address` is where the order goes. Otherwise it is the billing address. */
  delivers: boolean;
  /** Name, street, city and postal code, country. */
  address: string[];
  notes: string;
};
export type OrderMail = { subject: string; text: string; html: string };
type Shop = { name: string; url?: string };

export const CONFIRMATION_MESSAGE = "We’ve received your payment. Here’s what you ordered.";

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
const lines = (value: string) => escape(value).replace(/\r\n?|\n/g, "<br>");
/** A subject is one line, whatever a buyer typed as their name. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
const cents = (amount: number) => Math.round(amount * 100);

const INK = "#1c1c1a";
const MUTED = "#5f5f5a";
const LINE = "#e4e4df";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function amounts(currency: string) {
  const format = new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // "R 1,250.00" is written R1,250.00. A code such as KES keeps its space.
  return (amount: number) => format.format(amount).replace(/^(-?\p{Lu})\u00a0(?=\d)/u, "$1");
}

type Row = { label: string; value: string; strong?: true };

/** What the lines come to. The parts only show when they add up to what was paid. */
function totalRows(order: EmailedOrder): Row[] {
  const money = amounts(order.currency);
  const { delivers, delivery, discount, discountCode, subtotal, total, vat } = order;
  const paid = { label: `Total paid (${order.currency})`, value: money(total), strong: true } as const;
  const adds = cents(subtotal) - cents(discount) + cents(delivery) + cents(vat) === cents(total);
  if (!adds) return [paid, ...(vat ? [{ label: "VAT in this total", value: money(vat) }] : [])];
  return [
    { label: vat ? "Subtotal before VAT" : "Subtotal", value: money(subtotal) },
    ...(discount ? [{ label: discountCode ? `Discount (${discountCode})` : "Discount", value: "\u2212" + money(discount) }] : []),
    ...(delivers || delivery ? [{ label: delivers ? "Delivery" : "Collection", value: delivery ? money(delivery) : "Free" }] : []),
    ...(vat ? [{ label: "VAT", value: money(vat) }] : []),
    paid
  ];
}

const count = (order: EmailedOrder) => order.items.reduce((sum, { quantity }) => sum + quantity, 0);
const itemCount = (order: EmailedOrder) => count(order) === 1 ? "1 item" : `${count(order)} items`;

type Block =
  | { kind: "text"; text: string; muted?: true }
  | { kind: "order"; order: EmailedOrder }
  | { kind: "details"; details: readonly { label: string; lines: readonly string[] }[] }
  | { kind: "link"; label: string; url: string };

function orderText(order: EmailedOrder): string {
  const money = amounts(order.currency);
  return [
    ...order.items.map(({ quantity, sku, title, total }) => `${quantity} x ${title}${sku ? ` (${sku})` : ""}: ${money(total)}`),
    "",
    ...totalRows(order).map(({ label, value }) => `${label}: ${value}`)
  ].join("\n");
}

function blockText(block: Block): string {
  if (block.kind === "text") return block.text;
  if (block.kind === "link") return `${block.label}: ${block.url}`;
  if (block.kind === "order") return orderText(block.order);
  return block.details.map(({ label, lines: values }) => [`${label}:`, ...values].join("\n")).join("\n\n");
}

const cell = (style: string, content: string, right = false) =>
  `<td${right ? ' align="right"' : ""} valign="top" style="font-family:${FONT};${style}${right ? "white-space:nowrap;" : ""}">${content}</td>`;
const table = (rows: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${rows}</table>`;

function orderHtml(order: EmailedOrder): string {
  const money = amounts(order.currency);
  const items = order.items.map(({ quantity, sku, title, total }) => {
    const style = `padding:14px 0;border-top:1px solid ${LINE};font-size:15px;line-height:22px;color:${INK};`;
    const more = `Quantity ${quantity}${sku ? ` · ${escape(sku)}` : ""}`;
    return `<tr>${cell(`${style}word-break:break-word;`, `<strong style="font-weight:600;">${escape(title)}</strong><br><span style="font-size:13px;line-height:20px;color:${MUTED};">${more}</span>`)}` +
      `${cell(`${style}padding-left:16px;`, money(total), true)}</tr>`;
  }).join("");
  const rows = totalRows(order);
  const totals = rows.map(({ label, strong, value }, index) => {
    const style = `padding:${index === 0 ? "14px" : strong ? "12px" : "4px"} 0 ${strong ? "14px" : "4px"};${index === 0 ? `border-top:1px solid ${LINE};` : ""}` +
      (strong ? `font-size:17px;line-height:24px;font-weight:600;color:${INK};` : `font-size:14px;line-height:20px;color:${MUTED};`);
    return `<tr>${cell(style, escape(label))}${cell(`${style}padding-left:16px;`, value, true)}</tr>`;
  }).join("");
  return table(items) + table(totals, `border-bottom:1px solid ${LINE};`);
}

function blockHtml(block: Block): string {
  if (block.kind === "text") {
    return `<p style="margin:0;font-family:${FONT};font-size:${block.muted ? 14 : 16}px;line-height:${block.muted ? 21 : 25}px;color:${block.muted ? MUTED : INK};word-break:break-word;">${lines(block.text)}</p>`;
  }
  if (block.kind === "order") return orderHtml(block.order);
  if (block.kind === "link") {
    return `<a href="${escape(block.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${INK};font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;">${escape(block.label)}</a>`;
  }
  return block.details.map(({ label, lines: values }, index) =>
    `<p style="margin:${index ? "20px" : "0"} 0 0;font-family:${FONT};font-size:15px;line-height:23px;color:${INK};word-break:break-word;">` +
    `<span style="font-size:13px;line-height:20px;color:${MUTED};">${escape(label)}</span><br>${values.map(lines).join("<br>")}</p>`).join("");
}

/** One column that reads the same on a phone and in a wide window. Email apps ignore most modern styles, so tables and inline styles do the work. */
function page(shop: Shop, heading: string, preview: string, blocks: Block[]): Pick<OrderMail, "text" | "html"> {
  const name = shop.url
    ? `<a href="${escape(shop.url)}" style="color:${INK};text-decoration:none;">${escape(shop.name)}</a>` : escape(shop.name);
  const body = blocks.map((block) => `<tr><td style="padding:24px 0 0;">${blockHtml(block)}</td></tr>`).join("");
  return {
    text: [shop.name, heading, ...blocks.map(blockText)].join("\n\n"),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escape(heading)}</title></head>` +
      `<body style="margin:0;padding:0;background:#f5f5f2;">` +
      `<div style="display:none;max-height:0;overflow:hidden;">${escape(preview)}</div>` +
      table(`<tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;border-collapse:separate;background:#ffffff;border-radius:12px;"><tr><td style="padding:32px 28px;">` +
        table(`<tr><td style="font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${INK};">${name}</td></tr>` +
          `<tr><td style="padding:24px 0 0;"><h1 style="margin:0;font-family:${FONT};font-size:26px;line-height:32px;font-weight:600;letter-spacing:-0.01em;color:${INK};">${escape(heading)}</h1></td></tr>${body}`) +
        `</td></tr></table></td></tr>`, "background:#f5f5f2;") +
      "</body></html>"
  };
}

const addressOf = ({ address, delivers }: EmailedOrder) =>
  address.length ? [{ label: delivers ? "Delivery address" : "Billing address", lines: address }] : [];

/** To the buyer. `replies` says whether an answer to this email reaches the shop. */
export function confirmationEmail(shop: Shop, order: EmailedOrder, { message, replies }: { message?: string; replies: boolean }): OrderMail {
  const money = amounts(order.currency);
  return {
    subject: oneLine(`Your order from ${shop.name}`),
    ...page(shop, "Thank you for your order", `${itemCount(order)}, ${money(order.total)} in total.`, [
      { kind: "text", text: message?.trim() || CONFIRMATION_MESSAGE },
      { kind: "order", order },
      { kind: "details", details: [...addressOf(order), { label: "Order number", lines: [order.number] }] },
      ...(replies ? [{ kind: "text", muted: true, text: "Questions about your order? Reply to this email." } as const] : [])
    ])
  };
}

/** To the shop, with everything it needs to send the order. `url` opens the order in Source, for a reader who can. */
export function alertEmail(shop: Shop, order: EmailedOrder, url?: string): OrderMail {
  const { buyer } = order;
  const heading = `New order: ${amounts(order.currency)(order.total)}`;
  const notes = order.notes.trim();
  return {
    subject: oneLine(buyer.name ? `${heading} from ${buyer.name}` : heading).slice(0, 200),
    ...page(shop, heading, `${itemCount(order)}, paid.`, [
      { kind: "text", text: `${buyer.name || "A buyer"} paid for ${itemCount(order)}. Reply to this email to write to them.` },
      { kind: "order", order },
      { kind: "details", details: [
        { label: "Buyer", lines: [buyer.name, buyer.email, buyer.phone].filter(Boolean) }, ...addressOf(order),
        ...(notes ? [{ label: "Note from the buyer", lines: [notes] }] : []),
        { label: "Order number", lines: [order.number] }
      ] },
      ...(url ? [{ kind: "link", label: "Open the order in Source", url } as const] : [])
    ])
  };
}

/** A made-up order, for the preview. */
export function sampleOrder(currency: string, delivers: boolean): EmailedOrder {
  return {
    number: "TA-4b1f0c52", currency, delivers,
    buyer: { name: "Thandi Mokoena", email: "thandi@example.com", phone: "+27 82 555 0143" },
    items: [
      { title: "Stoneware mug", sku: "MUG-01", quantity: 2, total: 360 },
      { title: "Linen apron", sku: "APR-04", quantity: 1, total: 445 }
    ],
    subtotal: 700, discount: 0, discountCode: "", delivery: delivers ? 95 : 0, vat: 105, total: delivers ? 900 : 805,
    address: ["Thandi Mokoena", "12 Loop Street", "Cape Town, 8001", "South Africa"], notes: ""
  };
}
