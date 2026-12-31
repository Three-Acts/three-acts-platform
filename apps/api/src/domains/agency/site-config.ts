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

/** Settings saved in Source. A stored section replaces the site's environment settings for it. */
export type SiteConfig = {
  version: number;
  shop?: ShopPricing;
  email?: SiteEmail;
  analytics?: SiteAnalyticsReports;
  orderEmails?: SiteOrderEmails;
};
