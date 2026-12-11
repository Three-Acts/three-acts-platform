export const SITE_FEATURES = ["auth", "commerce", "forms"] as const;
export type SiteFeature = typeof SITE_FEATURES[number];
export type SiteFeaturesResponse = { features: SiteFeature[] };

export const siteApiPaths = { features: () => "/site/features" as const };
