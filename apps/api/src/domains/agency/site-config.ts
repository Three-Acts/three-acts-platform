import type { ShopPricing } from "../ecommerce/config.js";

/** Email from the site is sent under this name through the agency's email account. */
export type SiteEmail = { from: string; replyTo?: string };

/** The Google Analytics property its visitor reports come from. */
export type SiteAnalyticsReports = { propertyId: string };

/** What a sale sends: a confirmation to the buyer and an alert to the shop. */
export type SiteOrderEmails = {
  confirmation: {
    on: boolean;
    /** Opens the email, in place of the standard sentence. */
    message?: string;
    /** Where a buyer's answer goes, in place of the site's own reply address. */
    replyTo?: string;
  };
  alert: { on: boolean; recipients: string[] };
};

/** Buyers expect a confirmation. An alert needs an address first. */
export const DEFAULT_ORDER_EMAILS: SiteOrderEmails = { confirmation: { on: true }, alert: { on: false, recipients: [] } };
export const MAX_ALERT_RECIPIENTS = 5;
export const MAX_CONFIRMATION_MESSAGE = 1000;

/** What happens when a form, account or order arrives. `services/automation/config` checks the rules. */
export type SiteAutomation = {
  id: string;
  label: string;
  event: "form.submitted" | "account.created" | "order.paid";
  form?: string;
  fields: string[];
  when?: "marketing" | "reply" | "shipping-address";
  /** A webhook is signed with a key the API works out, so no secret is stored. */
  action: { type: "webhook"; url: string } | { type: "email"; to: string; subject: string };
};

/** What the agency sets up once for a website. */
export type SiteSetup = {
  automations?: SiteAutomation[];
  /** Editors who can read and answer form messages without being administrators. */
  responders?: string[];
  /** The public address, where another one serves the website. */
  canonicalOrigin?: string;
  /** The server that renders private drafts. */
  previewOrigin?: string;
  /** Visitors can attach a PDF to the inquiry form. */
  briefs?: boolean;
  /** A signed-in shopper's cart follows them to other devices. */
  savedCart?: boolean;
  /** Editors can keep private files. */
  privateFiles?: boolean;
};

/** Settings saved in Source. Locally, the environment fills in for a section that isn't stored. */
export type SiteConfig = {
  version: number;
  shop?: ShopPricing;
  email?: SiteEmail;
  analytics?: SiteAnalyticsReports;
  orderEmails?: SiteOrderEmails;
  setup?: SiteSetup;
  /** Gives the site's shoppers a fresh sign-in after it stops sharing a shop. */
  shopSession?: string;
};
