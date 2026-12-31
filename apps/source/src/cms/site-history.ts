import type { ApiFetch } from "@three-acts/sdk/auth";
import type { CmsRecord, RestoreEntry, RestorePlan } from "./types";

/** How a version was made. `automatic` is a publish Source started by itself. */
export type PublishEvent = "production" | "staging" | "scheduled" | "automatic";

/** What the site held after one publish. */
export type PublishedVersion = {
  revision: string;
  publishedAt: string;
  actor: string | null;
  event: PublishEvent;
  itemCount: number;
};
export type PublishedItem = { collection: string; id: string; values: CmsRecord["values"] };

export type SiteHistory = {
  /** Newest first. */
  versions: (offset: number, limit: number) => Promise<PublishedVersion[]>;
  /** What restoring this version would change. Refused when the site was published again after `expectedRevision`. */
  planRestore: (revision: string, expectedRevision: string | null) => Promise<RestorePlan>;
  /** Queues the version's content for the next publish. Items unpublished or deleted since stay off, except those in `bringBack`. */
  restore: (revision: string, expectedRevision: string | null, bringBack: Pick<RestoreEntry, "collectionId" | "id">[]) => Promise<RestorePlan>;
};

export function restSiteHistory(apiFetch: ApiFetch): SiteHistory {
  const post = (body: object) => apiFetch<RestorePlan>("/cms/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return {
    versions: async (offset, limit) =>
      (await apiFetch<{ versions: PublishedVersion[] }>(`/cms/history?offset=${offset}&limit=${limit}`, { cache: "no-store" })).versions,
    planRestore: (revision, expectedRevision) => post({ revision, expectedRevision, preview: true }),
    restore: (revision, expectedRevision, bringBack) => post({ revision, confirm: true, expectedRevision, bringBack })
  };
}

/**
 * The newest version that went to the live site, which a restore starts from. A
 * run of staging publishes can push it past the versions already loaded.
 */
export async function liveRevision(history: Pick<SiteHistory, "versions">, loaded: readonly PublishedVersion[], limit: number): Promise<string | null> {
  let page = loaded;
  for (let offset = loaded.length; ; offset += limit) {
    const live = page.find(({ event }) => event !== "staging");
    if (live) return live.revision;
    page = await history.versions(offset, limit);
    if (!page.length) return null;
  }
}
