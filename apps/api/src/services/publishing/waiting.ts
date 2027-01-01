import type { PublishStatus } from "../../domains/cms-schema/index.js";
import type { StoredRecord } from "../cms/collection-engine.js";

/** The website build that a publish waits for. Without an `id` it is the one created after `since`. */
export type WaitingBuild = { id?: string; after?: string; since: string; revision?: string };

type Before = Pick<StoredRecord, "publishStatus" | "liveValues">;

/**
 * A publish whose website build isn't live yet. The content is already changed,
 * because the website is built from it. This is what it replaced, so a failed
 * build can put it back. The database adds the two revisions and the shop's rows.
 */
export type WaitingPublication = {
  startedAt: string;
  actor: string;
  /** Collections that changed, for what follows once the website is live. */
  changed: string[];
  records: { collection: string; id: string; before: Before }[];
  /** Redirects that this publish removed, because their page came back. */
  rules: StoredRecord[];
  build?: WaitingBuild;
  revision?: string;
  previous?: string;
  shop?: { table: string; id: string; status: PublishStatus; data: unknown }[];
};

/** Statuses that a publish leaves. Any other means that someone edited the item since. */
const settled = (status: PublishStatus) => status === "published" || status === "not_published";

/** What an editor sees while the build runs: the status from before the publish. */
export function statusWhileWaiting(status: PublishStatus, before: PublishStatus | undefined): PublishStatus {
  return before && settled(status) ? before : status;
}

/** Puts an item back as it was. An edit made since then is kept, on top of the version that is live. */
export function undoPublished(row: StoredRecord, before: Before) {
  const liveValues = before.liveValues ?? null;
  if (settled(row.publishStatus)) row.publishStatus = before.publishStatus;
  else if (row.publishStatus === "queued_to_unpublish" && !liveValues) row.publishStatus = "not_published";
  row.liveValues = liveValues;
}
