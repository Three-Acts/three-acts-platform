import { createHash } from "node:crypto";
import { z } from "zod";
import type { SiteAutomation } from "../../domains/agency/index.js";
import { isAnswerKey } from "../forms/open-forms.js";
import { orderEmailRules, type OrderEmailRule } from "../shop/order-email-rules.js";
import { requestScope, sharedCms, siteEnv, type Scope } from "../workspaces.js";

// Only the agency's server configuration supplies a destination. The transaction
// gets the minimum routing plan. Neither credential nor endpoint goes to SQL.
const fields = {
  "form.submitted": ["form", "submittedBy", "email", "phone", "company", "message", "replyConsent", "marketingConsent", "submittedAt"],
  "account.created": ["name", "email", "marketingOptIn"],
  "order.paid": ["orderNumber", "customerName", "customerEmail", "total", "currency", "itemCount", "shippingName",
    "shippingAddress", "shippingCity", "shippingPostalCode", "shippingCountry"]
};
type Event = keyof typeof fields;

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const line = z.string().trim().min(1).max(100).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const action = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("webhook"),
    url: z.string().refine(value => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && !url.hash;
    }),
    secret: z.string().regex(/^[!-~]{32,512}$/)
  }),
  z.strictObject({ type: z.literal("email"), to: z.union([z.email(), z.literal("@customer")]), subject: line })
]);
const route = z.strictObject({
  id, label: line, event: z.enum(["form.submitted", "account.created", "order.paid"]),
  form: id.optional(), fields: z.array(z.string()), when: z.enum(["marketing", "reply", "shipping-address"]).optional(), action
}).refine(rule => {
  if ((rule.event === "form.submitted") !== Boolean(rule.form)) return false;
  if (rule.when === "shipping-address" && rule.event !== "order.paid") return false;
  if (rule.when === "reply" && rule.event !== "form.submitted") return false;
  if (rule.when === "marketing" && rule.event === "order.paid") return false;
  if (rule.action.type === "email" && rule.action.to === "@customer" &&
      (rule.event !== "order.paid" || !rule.fields.includes("customerEmail"))) return false;
  if (new Set(rule.fields).size !== rule.fields.length) return false;
  return rule.fields.every(key => fields[rule.event].includes(key) ||
    (rule.event === "form.submitted" && key.startsWith("answer.") && isAnswerKey(key.slice(7))));
});
export type Route = z.infer<typeof route>;
/** Set by the agency on the server, or by the shop in Source. */
export type Rule = Route | OrderEmailRule;

export function readRoutes(input: string): Route[] {
  const rules = z.array(route).parse(JSON.parse(input));
  if (new Set(rules.map(item => item.id)).size !== rules.length) throw new Error("Duplicate automation.");
  return rules;
}

/** Automations as Source stores them: a webhook has no key of its own, because `siteEnv` adds the one the API works out. */
export function readAutomations(input: unknown): SiteAutomation[] {
  if (!Array.isArray(input)) throw new Error("Expected a list.");
  const keyed = input.map((rule) => rule?.action?.type === "webhook"
    // A caller's own key fails as an unknown field would: it must not be stored.
    ? { ...rule, action: { ...rule.action, secret: "secret" in rule.action ? "" : "0".repeat(32) } } : rule);
  return readRoutes(JSON.stringify(keyed)).map((rule) => rule.action.type === "webhook"
    ? { ...rule, action: { type: "webhook", url: rule.action.url } } : { ...rule, action: rule.action });
}

/** Bind old work to its original recipient, event, filters and field selection,
 * even across deployments. A signing key can be rotated independently. */
export function binding(rule: Rule): string {
  const { id, event, fields, action } = rule;
  const { form, when } = "form" in rule || "when" in rule ? rule : {};
  return createHash("sha256").update(JSON.stringify([
    id, event, form, when, [...fields].sort(), action.type,
    ...(action.type === "webhook" ? [action.url] : action.type === "email" ? [action.to, action.subject] : [action.to])
  ])).digest("hex");
}

export function configuredRoutes({ workspace, site }: Scope = requestScope()) {
  const raw = siteEnv(workspace.key, site, "SITE_AUTOMATIONS");
  if (!raw) return [];
  try {
    return readRoutes(raw);
  } catch {
    // Never write a validation error containing the agency configuration to logs.
    return null;
  }
}

/** Everything that may send for a site. A broken agency setting never takes the shop's own emails with it. */
export function siteRules(scope: Scope = requestScope()): Rule[] {
  return [...orderEmailRules(scope.site), ...(configuredRoutes(scope) ?? [])];
}

export function automationsConfigured(): boolean {
  return sharedCms() && (configuredRoutes() === null || siteRules().length > 0);
}

export function capturePlan(scope: Scope, event: Event, form?: unknown) {
  const configured = configuredRoutes(scope);
  const matching = siteRules(scope).filter(rule => rule.event === event && ("form" in rule ? rule.form : undefined) === form);
  if (configured?.length === 0 && !matching.length) return;
  return [
    ...matching.map(rule => ({ id: rule.id, label: rule.label, fields: rule.fields, when: "when" in rule ? rule.when : undefined, binding: binding(rule) })),
    // Record a visible failure if configured incorrectly. Never reject an
    // otherwise valid signup, payment or form because an action is malformed.
    ...(configured ? [] : [{ id: "!invalid", label: "Automation setup", fields: [] }])
  ];
}
