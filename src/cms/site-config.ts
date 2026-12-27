import type { ShopPricing } from "@three-acts/authoring/commerce";

export type { ShopPricing };

export type SiteEmail = { from: string; replyTo?: string };
/** The Google Analytics property that reports come from. */
export type SiteAnalyticsReports = { propertyId: string };
type ConfigSource = "stored" | "environment" | "none";

/** Workspace admins outside the agency only receive `version`, `shop` and `source.shop`. `analyticsAccount` is the address that needs access to a property. */
export type SiteConfig = {
  version: number;
  shop: ShopPricing | null;
  source: { shop: ConfigSource; email?: ConfigSource; analytics?: ConfigSource };
  email?: SiteEmail | null;
  analytics?: SiteAnalyticsReports | null;
  analyticsAccount?: string | null;
};

/** Each section is replaced as a whole. `null` clears it. */
export type SiteConfigPatch = {
  expectedVersion: number;
  shop?: ShopPricing | null;
  email?: SiteEmail | null;
  analytics?: SiteAnalyticsReports | null;
};
