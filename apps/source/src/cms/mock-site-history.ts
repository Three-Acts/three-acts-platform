import { CmsError, type RestorePlan } from "./types";
import type { PublishedItem, PublishedVersion, SiteHistory } from "./site-history";

type Checkpoint = Omit<PublishedVersion, "itemCount"> & { items: PublishedItem[] };

/**
 * The site after each publish, newest first, with the API's own refusals.
 * `apply` queues a version's content, or only plans to without `bringBack`, and `actor` is who's signed in.
 */
export function createMockSiteHistory({ actor, apply, live }: { actor: () => string | null; apply: (items: PublishedItem[], bringBack: string[] | null) => RestorePlan; live: () => PublishedItem[] }) {
  const checkpoints: Checkpoint[] = [];

  function capture(version: Partial<Checkpoint> = {}) {
    const checkpoint: Checkpoint = {
      revision: crypto.randomUUID(), publishedAt: new Date().toISOString(), actor: actor(), event: "production", items: live(), ...version
    };
    checkpoints.unshift({ ...checkpoint, items: structuredClone(checkpoint.items) });
  }

  function itemsOf(revision: string, expectedRevision: string | null) {
    const version = checkpoints.find((entry) => entry.revision === revision);
    if (!version) throw new CmsError("not_found", "Version unavailable");
    const current = checkpoints.find(({ event }) => event !== "staging")?.revision ?? null;
    if (current !== expectedRevision) throw new CmsError("conflict", "The site was published again. Reload the versions before restoring.");
    return structuredClone(version.items);
  }

  const client: SiteHistory = {
    async versions(offset, limit) {
      return checkpoints.slice(offset, offset + limit).map(({ items, ...version }) => ({ ...version, itemCount: items.length }));
    },
    planRestore: async (revision, expectedRevision) => apply(itemsOf(revision, expectedRevision), null),
    restore: async (revision, expectedRevision, bringBack) =>
      apply(itemsOf(revision, expectedRevision), bringBack.map(({ collectionId, id }) => `${collectionId}/${id}`))
  };

  /** The newest version never went live after all. */
  const discard = () => void checkpoints.shift();

  return { capture, client, discard };
}
