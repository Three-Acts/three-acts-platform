import type { SiteOrderEmails } from "@three-acts/authoring/agency";
import type { ShopPricing } from "@three-acts/authoring/commerce";

export type { ShopPricing, SiteOrderEmails };

export type SiteEmail = { from: string; replyTo?: string };
/** The Google Analytics property that reports come from. */
export type SiteAnalyticsReports = { propertyId: string };
type ConfigSource = "stored" | "environment" | "none";

/** Workspace admins outside the agency don't receive `email` and `analytics`. `analyticsAccount` is the address that needs access to a property. */
export type SiteConfig = {
  version: number;
  shop: ShopPricing | null;
  /** What a sale sends, on a site whose shop can. */
  orderEmails?: SiteOrderEmails;
  /** Whether the site can send email at all, and where an answer goes unless `orderEmails` says otherwise. */
  sending?: { ready: boolean; replyTo: string | null };
  source: { shop: ConfigSource; email?: ConfigSource; analytics?: ConfigSource; orderEmails?: ConfigSource };
  email?: SiteEmail | null;
  analytics?: SiteAnalyticsReports | null;
  analyticsAccount?: string | null;
  /** Sign in to Google is offered only when the platform has this. */
  googleClientId?: string | null;
};

/** Each section is replaced as a whole. `null` clears it. */
export type SiteConfigPatch = {
  expectedVersion: number;
  shop?: ShopPricing | null;
  email?: SiteEmail | null;
  analytics?: SiteAnalyticsReports | null;
  orderEmails?: SiteOrderEmails | null;
};
