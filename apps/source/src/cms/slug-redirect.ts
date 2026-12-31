import { redirectSource, slugAddress } from "@three-acts/authoring/cms";
import type { ApiFetch } from "@three-acts/sdk/auth";
import { awayOwner, CmsError, cmsApiPaths, type CmsRecord } from "./types";

export type SlugChange = {
  collectionId: string;
  recordId: string;
  liveSlug: string;
  slug: string;
  replaceModifiedAt?: string;
};

export function slugPaths(prefix: string, { liveSlug, slug, collectionId, recordId }: SlugChange) {
  const path = prefix.replace(/^(?:https?:\/\/)?[^/]+/i, "");
  const from = slugAddress(path, liveSlug);
  const targetUrl = slugAddress(path, slug);
  if (!path.startsWith("/") || !path.endsWith("/") || !from || !targetUrl || from === targetUrl) return null;
  return {
    sourcePath: from.slice(1),
    targetUrl,
    ruleId: `slug:${collectionId}:${encodeURIComponent(recordId)}:${liveSlug}`
  };
}

export function isManagedPath(collectionId: string | undefined, ruleId: unknown, key: string) {
  if (collectionId !== "redirect-rules") return false;
  // Where the visitors of an unpublished page go is the editor's to change.
  if (awayOwner(ruleId)) return key === "sourcePath";
  return (key === "sourcePath" || key === "targetUrl") && String(ruleId).startsWith("slug:");
}

export function assertManagedPathsKept(collectionId: string, stored: CmsRecord, values: CmsRecord["values"]) {
  for (const key of ["sourcePath", "targetUrl"]) {
    if (isManagedPath(collectionId, stored.values.ruleId, key) && values[key] !== stored.values[key]) {
      throw new CmsError("validation", awayOwner(stored.values.ruleId) ? "The page that was unpublished controls this path. Delete this rule and add a manual redirect to change it." : "The item’s slug controls these paths. Delete this rule and add a manual redirect to change them.");
    }
  }
}

export function matchingRedirects(records: CmsRecord[], sourcePath: string) {
  return records.filter(rule => redirectSource(String(rule.values.sourcePath)) === sourcePath);
}

export function requestSlugRedirect(apiFetch: ApiFetch, { collectionId, recordId, ...request }: SlugChange) {
  return apiFetch<CmsRecord>(`${cmsApiPaths.record(collectionId, recordId)}/redirect`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request)
  });
}
