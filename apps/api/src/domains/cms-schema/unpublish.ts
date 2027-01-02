import { previousArticleSlugs } from "../../contracts/content/index.js";
import { hasPublishWorkflow } from "./columns.js";
import { redirectPath, slugAddress } from "./redirects.js";
import { referencingFields, typedReferenceDetails, type ReferenceUse } from "./references.js";
import type { CmsCollection, CmsRecord, CmsRecordValue, PublishStatus } from "./types.js";

type Values = Record<string, CmsRecordValue>;

/** A page from the website's own code. Its record holds its settings, so the page is on the website with or without one. */
const PAGES = "page-settings";

export const isSitePage = (collectionId: string) => collectionId === PAGES;

/** Whether visitors can open this item, going by its published copy. */
export function isOnSite(collectionId: string, record: Pick<CmsRecord, "liveValues">): boolean {
  return isSitePage(collectionId) ? record.liveValues?.offline !== true : Boolean(record.liveValues);
}

/** The website fills in these settings itself, so nothing is waiting to be published. A page's name is only for Source. */
export function usesPageDefaults(record: Pick<CmsRecord, "values" | "liveValues">): boolean {
  return !record.liveValues && Object.entries(record.values).every(([key, value]) =>
    key === "pageName" || key === "pagePath" || value === null || value === undefined || value === "" || value === false);
}

/**
 * The status staff see. A page from the website's code comes off and returns
 * through its `offline` setting, which is published like any other change, so
 * its status says what happens to the page and not to its settings.
 */
export function shownStatus(collectionId: string, record: Pick<CmsRecord, "publishStatus" | "values" | "liveValues">): PublishStatus {
  const { publishStatus, values, liveValues } = record;
  if (!isSitePage(collectionId)) return publishStatus;
  const leaving = values.offline === true;
  const gone = liveValues?.offline === true;
  if (publishStatus === "queued_to_publish") return leaving && !gone ? "queued_to_unpublish" : publishStatus;
  if (gone) return "not_published";
  if (usesPageDefaults(record)) return "published";
  return publishStatus === "not_published" ? "draft" : publishStatus;
}

/**
 * A page from the website's code can't leave the content, because it isn't in
 * it. Its settings say that it is off the website, and are published like any
 * other change. Its other settings stay as they are.
 */
export function pageChange(record: CmsRecord, status: PublishStatus): CmsRecord {
  const gone = record.liveValues?.offline === true;
  if (status === "not_published" && gone) {
    return record.values.offline === true ? record : { ...record, values: { ...record.values, offline: true }, publishStatus: "draft" };
  }
  const offline = status === "not_published" || (status === "draft" && gone);
  return { ...record, values: { ...record.values, offline }, publishStatus: status === "draft" ? "draft" : "queued_to_publish" };
}

/** `/blog/` for a collection whose items have their own page, from the slug field that declares it. */
export function pagePrefix(collection: CmsCollection): string | null {
  const field = collection.fields.find(({ type, key }) => type === "slug" && key === "slug");
  return field?.type === "slug" && field.urlPrefix ? field.urlPrefix.replace(/^(?:https?:\/\/)?[^/]+/i, "") : null;
}

/**
 * Every address of this website that shows the item now, or leads to it. Its
 * page comes first. Only the website knows the prefix of a site's own collection.
 */
export function liveAddresses(collection: CmsCollection, record: Pick<CmsRecord, "values" | "liveValues">, prefix = pagePrefix(collection)): string[] {
  if (isSitePage(collection.id)) return isOnSite(collection.id, record) ? [String(record.values.pagePath ?? "")].filter(Boolean) : [];
  const live = record.liveValues;
  const page = prefix && live ? slugAddress(prefix, live.slug) : null;
  if (!page) return [];
  const earlier = collection.id === "articles" ? previousArticleSlugs(live!.previousSlugs).flatMap((slug) => slugAddress(prefix!, slug) ?? []) : [];
  return [...new Set([page, ...earlier])];
}

// --- Where an unpublished page's visitors go ---------------------------------

/** 301: gone for good. 302: hidden for now. */
export type AwayRedirect = { targetUrl: string; statusCode: "301" | "302" };

/**
 * The rule that takes over an unpublished page's address says whose address it
 * is, in the system-only `ruleId`. It is served only while that page is off
 * the website, so it can be written before the page goes and left behind when
 * the page stays after all.
 */
export function awayRuleId(collectionId: string, recordId: string, path: string): string {
  return `away:${collectionId}:${encodeURIComponent(recordId)}:${path}`;
}

/** The choice made for these items before, going by their rules. Null for none, undefined for items that don't wait yet. */
export function awayChoice(collectionId: string, records: readonly CmsRecord[], rules: readonly CmsRecord[]): AwayRedirect | null | undefined {
  const ids = new Set(records.filter((record) => shownStatus(collectionId, record) === "queued_to_unpublish").map(({ id }) => id));
  const rule = rules.find(({ values }) => {
    const owner = awayOwner(values.ruleId);
    return owner?.collectionId === collectionId && ids.has(owner.recordId);
  });
  if (!rule) return ids.size === records.length ? null : undefined;
  return { targetUrl: String(rule.values.targetUrl), statusCode: rule.values.statusCode === "301" ? "301" : "302" };
}

export function awayOwner(ruleId: unknown): { collectionId: string; recordId: string; path: string } | null {
  const [, collectionId, id, path] = /^away:([^:]+):([^:]+):(\/.*)$/.exec(String(ruleId ?? "")) ?? [];
  if (!collectionId) return null;
  try {
    return { collectionId, recordId: decodeURIComponent(id), path };
  } catch {
    return null;
  }
}

// --- What links to it --------------------------------------------------------

/** A saved item that links to the one being taken down, and the fields it does so in. */
export type LinkUse = ReferenceUse & { fields: string[] };

export type UnpublishReviewItem = {
  id: string;
  title: string;
  /** The page visitors lose. Absent when the item has no page of its own. */
  path?: string;
  /** Items to change so that nothing keeps linking here. */
  links: LinkUse[];
  /** Other pages of the live website whose code links to this one. `pageCount` counts all of them. */
  pages: { path: string; title: string }[];
  pageCount: number;
  /** Also linked from the header or footer of the website. */
  menu: boolean;
};

export type UnpublishReview = {
  items: UnpublishReviewItem[];
  /** False when the live website couldn't say which of its pages link here. */
  pagesChecked: boolean;
  /** Where to send visitors, unless staff choose better: the closest page above the first of these. */
  redirectTo: string;
  /** The pages from the website's code that stay, to choose from. An item's page or another website can be typed. */
  targets: { path: string; title: string }[];
  /** What was chosen before, for items that already wait to come off. Null for no redirect. */
  chosen?: AwayRedirect | null;
  /** Only for a review that names a redirect. False when no page of this website is known at its target. */
  targetFound?: boolean;
};

/** Addresses in a stored value, whatever its format: a link, rich text, a list or its translations. */
function* pathsIn(text: string, host?: string): Generator<string> {
  for (const [, origin, path] of text.matchAll(/(https?:\/\/[^\s/"'<>()\\]+)?(\/[\w\p{L}\p{M}\p{N}.~%/-]*)/gu)) {
    if (origin && origin.replace(/^https?:\/\/(?:www\.)?/i, "").toLowerCase() !== host) continue;
    if (!/[^./]/.test(path)) continue;
    const clean = redirectPath(path.replace(/[./]+$/, ""));
    yield clean;
    // The same page in another language.
    const localized = /^\/[a-z]{2}(?:-[a-z]{2,4})?(\/.+)$/i.exec(clean)?.[1];
    if (localized) yield localized;
  }
}

/** These hold an item's own address, not a link to another one. */
const ownAddress = new Set(["pagePath", "sourcePath", "ruleId", "slug", "previousSlugs"]);

/**
 * Which saved items link to these: through a reference to one of them, or
 * through its address in any field. Both the published and the working copy
 * count. An item that is off the website and one that leaves with them don't.
 */
export function linkUses(
  target: CmsCollection,
  records: readonly CmsRecord[],
  sources: ReadonlyArray<{ collection: CmsCollection; records: readonly CmsRecord[] }>,
  siteUrl?: string,
  prefix?: string | null
): Map<string, LinkUse[]> {
  const leaving = new Set(records.map(({ id }) => id));
  const byPath = new Map(records.flatMap((record) => liveAddresses(target, record, prefix ?? undefined).map((path) => [path, record.id] as const)));
  const registry = sources.map(({ collection }) => collection);
  const named = referencingFields(target.id, registry);
  const host = siteUrl?.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/.*$/, "").toLowerCase();
  const found = new Map<string, LinkUse[]>(records.map(({ id }) => [id, []]));

  for (const { collection, records: rows } of sources) {
    const labels = new Map(collection.fields.map(({ key, label }) => [key, label]));
    const typed = new Map<string, { targetId: string; fieldLabel: string }[]>();
    for (const use of typedReferenceDetails(collection, rows, target.id, leaving)) typed.set(use.id, [...typed.get(use.id) ?? [], use]);
    const slugs = named.filter((reference) => reference.collection.id === collection.id);
    for (const row of rows) {
      if (collection.id === target.id && leaving.has(row.id)) continue;
      if (hasPublishWorkflow(collection) && !isSitePage(collection.id) && !row.liveValues && row.publishStatus === "not_published") continue;
      const copies = [row.values, ...(row.liveValues ? [row.liveValues] : [])];
      const fields = new Map<string, Set<string>>();
      const add = (id: string, label: string) => fields.set(id, (fields.get(id) ?? new Set()).add(label));

      for (const use of typed.get(row.id) ?? []) add(use.targetId, use.fieldLabel);
      for (const { field, valueField } of slugs) {
        const values = new Set(copies.map((copy) => copy[field.key]).filter(Boolean));
        for (const record of records) {
          if ([record.values[valueField], record.liveValues?.[valueField]].some((value) => value && values.has(value))) add(record.id, field.label);
        }
      }
      if (byPath.size) {
        for (const copy of copies) {
          for (const [key, value] of Object.entries(copy)) {
            if (typeof value !== "string" || !value.includes("/") || ownAddress.has(key)) continue;
            for (const path of pathsIn(value, host)) {
              const id = byPath.get(path);
              if (id) add(id, labels.get(key) ?? key);
            }
          }
        }
      }
      for (const [id, used] of fields) {
        found.get(id)?.push({
          collectionId: collection.id, collectionLabel: collection.label, id: row.id,
          title: linkTitle(collection, row.values), fields: [...used]
        });
      }
    }
  }
  return found;
}

function linkTitle(collection: CmsCollection, values: Values): string {
  if (collection.id === "redirect-rules") return `/${String(values.sourcePath ?? "").replace(/^\/+/, "")}`;
  return String((collection.titleField ? values[collection.titleField] : "") || "Untitled");
}
