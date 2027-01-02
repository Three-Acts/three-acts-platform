import { z } from "zod";
import {
  conflict, DEFAULT_ORDER_EMAILS, forbidden, invalid, isAgencyAdmin, MAX_ALERT_RECIPIENTS, MAX_CONFIRMATION_MESSAGE, notFound, requireEmail,
  workspaceCapabilities, workspaceRole,
  type AgencyDocument, type Command, type Site, type SiteAnalyticsReports, type SiteConfig, type SiteEmail, type SiteOrderEmails, type SiteSetup
} from "../../domains/agency/index.js";
import type { ShopPricing } from "../../domains/ecommerce/index.js";
import { parseShopPricing, readShopPricing } from "../shop/pricing-settings.js";
import { serviceAccount } from "../analytics/google.js";
import { readAutomations } from "../automation/config.js";
import { siteEmailConfigured } from "../email.js";
import { isHosted, sharedCms, siteEnv } from "../workspaces.js";

type Target = { key: string; siteSlug: string };
type Source = "stored" | "environment" | "none";

export type SiteConfigView = {
  version: number;
  shop: ShopPricing | null;
  /** Agency admins only, like its source. */
  email?: SiteEmail | null;
  /** Agency admins only: the account behind these reports can read every client's. */
  analytics?: SiteAnalyticsReports | null;
  /** The address that needs the Editor role on the property, or null before it is set up. */
  analyticsAccount?: string | null;
  /** The public ID Source signs in to Google with, or null before it is set up. */
  googleClientId?: string | null;
  /** What a sale sends. Only for a site with a shop in the shared database, which is what remembers the emails still to send. */
  orderEmails?: SiteOrderEmails;
  /** Beside `orderEmails`: whether this site can send email at all, and where an answer goes unless they say otherwise. */
  sending?: { ready: boolean; replyTo: string | null };
  /** Agency admins only: what the agency set up once for this site. */
  setup?: SiteSetup;
  source: { shop: Source; email?: Source; analytics?: Source; orderEmails?: Source };
};

const FIELDS = ["expectedVersion", "shop", "email", "analytics", "orderEmails", "setup"];
const AGENCY_FIELDS = { email: "email settings", analytics: "where reports come from", setup: "how this website is set up" };

function configurable(doc: AgencyDocument, actorId: string, { key, siteSlug }: Target): { site: Site; agencyAdmin: boolean } {
  const workspace = doc.workspaces.find((candidate) => candidate.key === key);
  if (!workspace || !workspaceRole(doc, actorId, workspace)) throw notFound("This workspace no longer exists.");
  if (!workspaceCapabilities(doc, actorId, workspace).manageSites) throw forbidden();
  const site = workspace.sites.find(({ slug }) => slug === siteSlug);
  if (!site) throw notFound("This site no longer exists.");
  return { site, agencyAdmin: isAgencyAdmin(doc, actorId) };
}

const sourceOf = (stored: unknown, environment: unknown): Source => stored ? "stored" : environment ? "environment" : "none";

/** Where an answer to the site's emails goes. Nobody's own site is behind the agency's sender. */
export function siteReplyAddress(config: SiteConfig | undefined): string | undefined {
  const { from, replyTo } = config?.email ?? {};
  return replyTo ?? (from && (/<([^<>]+)>$/.exec(from)?.[1] ?? from));
}

/** Environment values are shown for sections that aren't stored. */
function view(key: string, { slug, config, shop: installed }: Site, agencyAdmin: boolean): SiteConfigView {
  const pricing = siteEnv(key, { slug }, "SHOP_PRICING");
  const shop = config?.shop ?? (pricing === undefined ? null : readShopPricing(pricing) ?? null);
  const version = config?.version ?? 0;
  const from = siteEmailConfigured() && process.env.EMAIL_FROM?.trim();
  const sells = sharedCms() && installed;
  const source = { shop: sourceOf(config?.shop, pricing), ...(sells && { orderEmails: sourceOf(config?.orderEmails, undefined) }) };
  const own = {
    version, shop, source,
    ...(sells && {
      orderEmails: config?.orderEmails ?? DEFAULT_ORDER_EMAILS,
      sending: { ready: siteEmailConfigured() && Boolean(config?.email || from), replyTo: siteReplyAddress(config) ?? null }
    })
  };
  if (!agencyAdmin) return own;
  const propertyId = siteEnv(key, { slug }, "GA4_PROPERTY_ID")?.trim();
  return {
    ...own,
    email: config?.email ?? (from ? { from } : null),
    analytics: config?.analytics ?? (propertyId ? { propertyId } : null),
    analyticsAccount: serviceAccount()?.client_email ?? null,
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
    setup: config?.setup ?? {},
    source: { ...source, email: sourceOf(config?.email, from), analytics: sourceOf(config?.analytics, propertyId) }
  };
}

export const readSiteConfig: Command<Target, SiteConfigView> = (doc, context, target) => {
  const { site, agencyAdmin } = configurable(doc, context.actorId, target);
  return view(target.key, site, agencyAdmin);
};

function readSender(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  const named = /^([^<>"\p{Cc}]{1,80}?)\s*<([^<>\s]+)>$/u.exec(text);
  return named ? `${named[1].trim()} <${readAddress("email.from", named[2])}>` : readAddress("email.from", text);
}

/** One bare address. The email service refuses anything else, and with it every email. */
function readAddress(field: string, value: unknown): string {
  const address = requireEmail(field, value);
  if (!z.email().safeParse(address).success) throw invalid(field, "Enter a full email address, like name@studio.com.");
  return address;
}

function readEmail(value: unknown): SiteEmail {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("email", "Send an object, or null to clear these settings.");
  if (Object.keys(value).some((name) => name !== "from" && name !== "replyTo")) {
    throw invalid("email", "These settings include a name that isn’t supported.");
  }
  const { from, replyTo } = value as Record<string, unknown>;
  return { from: readSender(from), ...(replyTo ? { replyTo: readAddress("email.replyTo", replyTo) } : {}) };
}

function readAnalytics(value: unknown): SiteAnalyticsReports {
  const propertyId = value && typeof value === "object" && Object.keys(value).join() === "propertyId" ? (value as SiteAnalyticsReports).propertyId : undefined;
  if (typeof propertyId !== "string" || !/^\d{1,20}$/.test(propertyId.trim())) {
    throw invalid("analytics.propertyId", "A property ID is a number, such as 412345678. It is not the Measurement ID that starts with G-.");
  }
  return { propertyId: propertyId.trim() };
}

const isPlain = (value: unknown, names: readonly string[]): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value!).every((name) => names.includes(name));

function readOrderEmails(value: unknown): SiteOrderEmails {
  const unsupported = () => invalid("orderEmails", "Send a confirmation and an alert, each with on set to true or false.");
  if (!isPlain(value, ["confirmation", "alert"])) throw unsupported();
  const { alert, confirmation } = value;
  if (!isPlain(confirmation, ["on", "message", "replyTo"]) || !isPlain(alert, ["on", "recipients"]) ||
      typeof confirmation.on !== "boolean" || typeof alert.on !== "boolean" || !Array.isArray(alert.recipients)) throw unsupported();
  const { message = "", replyTo } = confirmation;
  if (typeof message !== "string" || message.trim().length > MAX_CONFIRMATION_MESSAGE) {
    throw invalid("orderEmails.confirmation.message", `Use up to ${MAX_CONFIRMATION_MESSAGE} characters.`);
  }
  const field = "orderEmails.alert.recipients";
  const recipients = [...new Set(alert.recipients.map((address) => readAddress(field, address)))];
  if (recipients.length > MAX_ALERT_RECIPIENTS) throw invalid(field, `Add up to ${MAX_ALERT_RECIPIENTS} addresses.`);
  if (alert.on && !recipients.length) throw invalid(field, "Add at least one address.");
  return {
    confirmation: {
      on: confirmation.on, ...(message.trim() && { message: message.trim() }),
      ...(replyTo ? { replyTo: readAddress("orderEmails.confirmation.replyTo", replyTo) } : {})
    },
    alert: { on: alert.on, recipients }
  };
}

const MAX_RESPONDERS = 20;
const SWITCHES = ["briefs", "savedCart", "privateFiles"] as const;

function readOrigin(field: string, value: unknown, local = false): string {
  const url = typeof value === "string" ? URL.parse(value.trim()) : null;
  if (!url || url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !(url.protocol === "https:" || (local && !isHosted() && url.protocol === "http:"))) {
    throw invalid(field, "Enter an address that starts with https://, without a path.");
  }
  return url.origin;
}

/** Each part replaces the stored one. A part left out is removed. */
function readSetup(value: unknown): SiteSetup {
  const names = ["automations", "responders", "canonicalOrigin", "previewOrigin", ...SWITCHES];
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((name) => !names.includes(name))) {
    throw invalid("setup", `Send an object with any of ${names.join(", ")}.`);
  }
  const { automations, responders, canonicalOrigin, previewOrigin, ...switches } = value as Record<string, unknown>;
  const setup: SiteSetup = {};
  if (automations !== undefined) {
    try {
      setup.automations = readAutomations(automations);
    } catch {
      throw invalid("setup.automations", "Check each automation’s event, fields and action. Leave out a webhook’s secret: the API works it out.");
    }
  }
  if (responders !== undefined) {
    if (!Array.isArray(responders) || responders.length > MAX_RESPONDERS) throw invalid("setup.responders", `List up to ${MAX_RESPONDERS} email addresses.`);
    setup.responders = [...new Set(responders.map((address) => requireEmail("setup.responders", address)))];
  }
  if (canonicalOrigin !== undefined) setup.canonicalOrigin = readOrigin("setup.canonicalOrigin", canonicalOrigin);
  if (previewOrigin !== undefined) setup.previewOrigin = readOrigin("setup.previewOrigin", previewOrigin, true);
  for (const name of SWITCHES) {
    if (switches[name] === undefined) continue;
    if (typeof switches[name] !== "boolean") throw invalid(`setup.${name}`, "Choose true or false.");
    setup[name] = switches[name];
  }
  return setup;
}

/** Saves the sections in `body`. A section left out keeps its value, and `null` clears it. */
export const updateSiteConfig: Command<Target & { body: Record<string, unknown> }, SiteConfigView> = (doc, context, { body, ...target }) => {
  const { site, agencyAdmin } = configurable(doc, context.actorId, target);
  for (const [field, label] of Object.entries(AGENCY_FIELDS)) {
    if (!agencyAdmin && field in body) throw forbidden(`Only the agency’s admins can change ${label}.`);
  }
  if (Object.keys(body).some((field) => !FIELDS.includes(field))) throw invalid("config", "These settings include a name that isn’t supported.");
  const version = site.config?.version ?? 0;
  if (body.expectedVersion !== version) {
    throw conflict("config_changed", "These settings changed since you opened them. Reload before saving.");
  }

  const next: SiteConfig = { ...site.config, version: version + 1 };
  if (body.shop === null) delete next.shop;
  else if (body.shop !== undefined) {
    next.shop = parseShopPricing(body.shop);
    if (!next.shop) throw invalid("shop", "Complete the currency, VAT and delivery settings. Amounts use up to two decimal places.");
  }
  if (body.email === null) delete next.email;
  else if (body.email !== undefined) next.email = readEmail(body.email);
  if (body.analytics === null) delete next.analytics;
  else if (body.analytics !== undefined) next.analytics = readAnalytics(body.analytics);
  if (body.orderEmails === null) delete next.orderEmails;
  else if (body.orderEmails !== undefined) {
    if (!sharedCms() || !site.shop) throw invalid("orderEmails", "This site has no shop that can send order emails.");
    next.orderEmails = readOrderEmails(body.orderEmails);
  }
  if (body.setup === null) delete next.setup;
  else if (body.setup !== undefined) next.setup = readSetup(body.setup);
  site.config = next;
  return view(target.key, site, agencyAdmin);
};
