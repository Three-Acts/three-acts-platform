import { conflict, DEFAULT_ORDER_EMAILS, forbidden, invalid, isAgencyAdmin, requireEmail, type Command } from "@three-acts/authoring/agency";
import { mockSetting } from "./mock-faults";
import { findSite, managedWorkspace, mockSharedSites } from "./mock-sites";
import type { ShopPricing, SiteAnalyticsReports, SiteConfig, SiteConfigPatch, SiteEmail, SiteOrderEmails } from "./site-config";

/** Mock-only switch (sessionStorage): `environment` shows shop pricing that comes from the API's environment. */
const MOCK_CONFIG_KEY = "three-acts:mock-config";
/** Mock-only: a client ID here offers Connect with Google. Sample data has none, because Google refuses a made-up one. */
const MOCK_GOOGLE_KEY = "three-acts:mock-google";

export type SavedConfig = { version: number; shop?: ShopPricing; email?: SiteEmail; analytics?: SiteAnalyticsReports; orderEmails?: SiteOrderEmails };

const environment = {
  shop: {
    currency: "ZAR", vatRate: 0.15, pricesIncludeVat: true,
    shipping: { domesticCountry: "ZA", delivery: true, domestic: 80, international: 450, freeOverInclVat: 1000, collection: 0 }
  } satisfies ShopPricing,
  email: { from: "Three Acts Studio <hello@studio.example>" }
};

function view(config: SavedConfig | undefined, agencyAdmin: boolean): SiteConfig {
  const inherited = mockSetting(MOCK_CONFIG_KEY) === "environment" ? environment : undefined;
  const source = (stored: unknown, other: unknown): "stored" | "environment" | "none" => stored ? "stored" : other ? "environment" : "none";
  const { email } = config ?? {};
  const shared = mockSharedSites();
  const own = {
    version: config?.version ?? 0, shop: config?.shop ?? inherited?.shop ?? null,
    ...(shared && {
      orderEmails: config?.orderEmails ?? DEFAULT_ORDER_EMAILS,
      sending: { ready: true, replyTo: email ? email.replyTo ?? /<([^<>]+)>$/.exec(email.from)?.[1] ?? email.from : null }
    })
  };
  const sources = { shop: source(config?.shop, inherited), ...(shared && { orderEmails: source(config?.orderEmails, false) }) } as const;
  if (!agencyAdmin) return { ...own, source: sources };
  return {
    ...own,
    email: config?.email ?? environment.email,
    analytics: config?.analytics ?? null,
    analyticsAccount: "reports@three-acts.example",
    googleClientId: mockSetting(MOCK_GOOGLE_KEY) || null,
    source: { ...sources, email: source(config?.email, true), analytics: source(config?.analytics, false) }
  };
}

export const readSiteConfig: Command<{ key: string; siteSlug: string }, SiteConfig> = (doc, context, { key, siteSlug }) => {
  const site = findSite(managedWorkspace(doc, context.actorId, key), siteSlug);
  return structuredClone(view(site.config, isAgencyAdmin(doc, context.actorId)));
};

function checkShop({ currency, shipping, vatRate }: ShopPricing) {
  const money = [shipping.domestic, shipping.international, shipping.freeOverInclVat ?? 0];
  if (!/^[A-Z]{3}$/.test(currency) || !/^[A-Z]{2}$/.test(shipping.domesticCountry) || !(vatRate >= 0 && vatRate <= 1) || shipping.freeOverInclVat === undefined || !money.every((amount) => amount >= 0)) {
    throw invalid("shop", "Complete the currency, VAT and delivery settings. Amounts use up to two decimal places.");
  }
}

export const updateSiteConfig: Command<{ key: string; siteSlug: string; patch: SiteConfigPatch }, SiteConfig> = (doc, context, { key, siteSlug, patch }) => {
  const site = findSite(managedWorkspace(doc, context.actorId, key), siteSlug);
  const agencyAdmin = isAgencyAdmin(doc, context.actorId);
  const { analytics, email, orderEmails, shop } = patch;
  if (!agencyAdmin && email !== undefined) throw forbidden("Only the agency’s admins can change the email sender.");
  if (!agencyAdmin && analytics !== undefined) throw forbidden("Only the agency’s admins can change where reports come from.");
  const current = view(site.config, true);
  if (patch.expectedVersion !== current.version) throw conflict("config_changed", "These settings changed since you opened them. Reload before saving.");

  const next: SavedConfig = { ...site.config, version: current.version + 1 };
  if (shop) checkShop(shop);
  if (shop !== undefined) next.shop = shop ?? undefined;
  if (email) next.email = { from: email.from, ...(email.replyTo ? { replyTo: requireEmail("email.replyTo", email.replyTo) } : {}) };
  else if (email === null) delete next.email;
  if (analytics) {
    if (!/^\d{1,20}$/.test(analytics.propertyId)) throw invalid("analytics.propertyId", "A property ID is a number, such as 412345678. It is not the Measurement ID that starts with G-.");
    next.analytics = analytics;
  } else if (analytics === null) delete next.analytics;
  if (orderEmails) {
    const { alert, confirmation } = orderEmails;
    if (alert.on && !alert.recipients.length) throw invalid("orderEmails.alert.recipients", "Add at least one address.");
    next.orderEmails = {
      confirmation: { ...confirmation, ...(confirmation.replyTo && { replyTo: requireEmail("orderEmails.confirmation.replyTo", confirmation.replyTo) }) },
      alert: { on: alert.on, recipients: alert.recipients.map((address) => requireEmail("orderEmails.alert.recipients", address)) }
    };
  } else if (orderEmails === null) delete next.orderEmails;
  site.config = next;
  return structuredClone(view(next, agencyAdmin));
};
