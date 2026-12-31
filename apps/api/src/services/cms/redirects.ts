import { isSafeRedirectTarget, validateRedirectPaths } from "../../domains/cms-schema/redirects.js";
import {
  awayOwner, awayRuleId, CmsError, isLeaving, isOnSite, isPermanentRedirectCode, isSitePage, liveAddresses, pagePrefix, shownStatus, validateArticleRoutes,
  type AwayRedirect, type CmsCollection, type CmsRecord, type SlugRedirectBody
} from "../../domains/cms-schema/index.js";
import { isCollectionEnabled } from "../features.js";
import { currentSite } from "../workspaces.js";
import { siteWrite } from "./shared-store.js";
import { siteCollectionRegistry } from "./site-registry.js";
import { createSystemRecord, findRecords, getRecord, listPublishedRecords, updateSystemRecord } from "./service.js";

export function validateReleaseRedirects(articles: CmsRecord[], rules: CmsRecord[]) {
  validateArticleRoutes(articles, rules, currentSite()?.siteUrl);
}

type RedirectStatusCode = 301 | 302 | 307 | 308;
type RedirectRule = {
  sourcePath: string;
  targetUrl: string;
  statusCode: RedirectStatusCode;
  permanent: boolean;
};

function statusCodeFrom(value: unknown): RedirectStatusCode {
  const parsed = Number(value);
  return parsed === 301 || parsed === 302 || parsed === 307 || parsed === 308 ? parsed : 301;
}

// Only a slug with a declared route creates a public page. Never trust an
// editor-supplied path, origin or record snapshot for this decision.
function sitePrefixes() {
  const prefixes = new Map<string, string>();
  for (const collection of siteCollectionRegistry()) {
    const prefix = pagePrefix(collection);
    if (prefix && isCollectionEnabled(collection.id)) prefixes.set(collection.id, prefix);
  }
  return prefixes;
}

function safeSlug(value: unknown): value is string {
  return typeof value === "string" && /^[\w~-][\w.~-]{0,254}$/.test(value);
}

function sourceOf(record: CmsRecord) {
  return String(record.values.sourcePath ?? "").trim().replace(/^\/+|\/+$/g, "");
}

// ruleId is an existing, system-only identifier. Imports and editor saves
// cannot set it. A record can have several retired paths over its lifetime.
function owner(collectionId: string, recordId: string) {
  return `slug:${collectionId}:${encodeURIComponent(recordId)}`;
}

export function createSlugRedirect(collectionId: string, recordId: string, request: SlugRedirectBody) {
  return siteWrite(() => slugRedirectOnce(collectionId, recordId, request));
}

async function slugRedirectOnce(collectionId: string, recordId: string, request: SlugRedirectBody) {
  const prefix = sitePrefixes().get(collectionId);
  if (!prefix || !safeSlug(request?.liveSlug) || !safeSlug(request.slug) || request.liveSlug === request.slug) {
    throw new CmsError("validation", "Choose a page with a new, valid slug.");
  }
  const record = await getRecord(collectionId, recordId);
  if (record.liveValues?.slug !== request.liveSlug || record.values.slug !== request.slug) {
    throw new CmsError("conflict", "The saved or published slug changed. Check the page before creating a redirect.");
  }
  const sourcePath = prefix.slice(1) + request.liveSlug;
  const targetUrl = prefix + request.slug;
  const ruleId = `${owner(collectionId, recordId)}:${request.liveSlug}`;
  const values = { ruleId, sourcePath, targetUrl, statusCode: "301" };
  // Older clients can still request a linked redirect for an article. Do
  // not also reserve a path already opted into on the article's draft.
  if (collectionId === "articles") {
    validateArticleRoutes([record], [{ values, publishStatus: "not_published" }], currentSite()?.siteUrl);
  }
  const matches = await findRecords("redirect-rules", rule => sourceOf(rule) === sourcePath);
  const existing = matches[0];
  if (existing) {
    if (matches.length > 1 || existing.values.ruleId !== ruleId || existing.values.statusCode !== "301") {
      throw new CmsError("conflict", "This path already has a rule. Review it in Settings → Redirects.");
    }
    if (existing.values.targetUrl === targetUrl) return existing;
    if (!request.replaceModifiedAt || request.replaceModifiedAt !== existing.modifiedAt) {
      throw new CmsError("conflict", "The redirect changed. Review it in Settings → Redirects.");
    }
    return updateSystemRecord("redirect-rules", existing.id, { targetUrl }, { expectedModifiedAt: existing.modifiedAt });
  }
  if (request.replaceModifiedAt) throw new CmsError("conflict", "The redirect was removed. Reload and try again.");
  return createSystemRecord("redirect-rules", values);
}

/** Changes to the redirect rules that go with taking items off the website or putting them back. */
export type RuleChange = { remove: string[]; insert: CmsRecord["values"][] };

/** The path a target has on this website. Null for another website. */
export function localTarget(targetUrl: string): string | null {
  const site = currentSite()?.siteUrl ?? "https://site.invalid";
  const url = URL.parse(targetUrl, site);
  if (url?.host !== new URL(site).host) return null;
  return url.pathname.replace(/(.)\/+$/, "$1");
}

/** `/faq` for `/fr/faq`. A page can have such a short address too, so look for the path itself first. */
export const withoutLanguage = (path: string) => path.replace(/^\/[a-z]{2}(?:-[a-z]{2,4})?(?=\/|$)/i, "") || "/";

/** The rules of items that stay on the website after all. They were never served, so they can go at once. */
export function ownRules(collection: CmsCollection, records: CmsRecord[], rules: CmsRecord[]): string[] {
  const ids = new Set(records.filter((record) => isOnSite(collection.id, record)).map(({ id }) => id));
  return rules.flatMap((rule) => {
    const owner = awayOwner(rule.values.ruleId);
    return owner?.collectionId === collection.id && ids.has(owner.recordId) ? [rule.id] : [];
  });
}

/**
 * The rules for a choice made while unpublishing: where visitors of each
 * page go once it is off the website. It replaces an earlier choice for the
 * same items, and `null` leaves their addresses without a redirect. Items
 * that are off already keep what was chosen for them.
 */
export function awayRules(collection: CmsCollection, records: CmsRecord[], redirect: AwayRedirect | null | undefined, rules: CmsRecord[], prefix?: string): RuleChange {
  const pages = new Map(records.flatMap((record) => liveAddresses(collection, record, prefix).map((path) => [path, record.id] as const)));
  const remove = new Set(ownRules(collection, records, rules));
  // Left behind by an item that had one of these addresses before.
  for (const rule of rules) if (awayOwner(rule.values.ruleId) && pages.has("/" + sourceOf(rule))) remove.add(rule.id);
  if (!redirect) return { remove: [...remove], insert: [] };

  const targetUrl = String(redirect.targetUrl ?? "").trim();
  const invalid = (message: string): never => { throw new CmsError("validation", message, { details: { field: "targetUrl" } }); };
  if (redirect.statusCode !== "301" && redirect.statusCode !== "302") invalid("Choose a permanent or a temporary redirect.");
  if (!/^(?:\/(?!\/)|https?:\/\/)/i.test(targetUrl)) invalid("Choose where visitors go: a path such as /blog, or an https:// address.");
  if (!pages.size) invalid("The address of this page isn’t known right now, so nobody can be sent on from it. Try again, or unpublish without a redirect.");

  // Another redirect may lead back here.
  const others = new Map(rules.filter(({ id }) => !remove.has(id)).map(({ values }) => ["/" + String(values.sourcePath ?? "").trim().replace(/^\/+|\/+$/g, ""), String(values.targetUrl)]));
  const pathOf = (url: string) => {
    const path = localTarget(url);
    return path === null || pages.has(path) || others.has(path) ? path : withoutLanguage(path);
  };
  const first = pathOf(targetUrl);
  for (let path = first, seen = new Set<string>(); path && !seen.has(path); path = others.has(path) ? pathOf(others.get(path)!) : null) {
    seen.add(path);
    if (pages.has(path)) invalid(path === first ? `${path} comes off the website too. Send visitors to another page.` : `${first} redirects back to ${path}, which comes off the website. Send visitors to another page.`);
  }
  const insert: CmsRecord["values"][] = [];
  for (const [path, id] of pages) {
    for (const rule of rules) {
      if (remove.has(rule.id) || "/" + sourceOf(rule) !== path) continue;
      invalid(`${path} already has a redirect in Settings → Redirects. Remove it first, or unpublish without a redirect.`);
    }
    const values = { ruleId: awayRuleId(collection.id, id, path), sourcePath: path, targetUrl, statusCode: redirect.statusCode };
    validateRedirectPaths(values);
    insert.push(values);
  }
  return { remove: [...remove], insert };
}

/**
 * The rules that do nothing after this publish, because their page is on the
 * website. Those are of no use any more, except the ones of an item that
 * waits to come off and isn't part of this publish.
 */
export async function idleRules(rules: CmsRecord[], queued: Map<string, CmsRecord[]>, saved: (collectionId: string) => Promise<CmsRecord[]>) {
  const known = new Set(siteCollectionRegistry().map(({ id }) => id));
  const collections = new Map<string, Map<string, CmsRecord>>();
  const idle = new Set<string>();
  const retired: string[] = [];
  for (const rule of rules) {
    const owner = awayOwner(rule.values.ruleId);
    if (!owner || !known.has(owner.collectionId)) continue;
    let rows = collections.get(owner.collectionId);
    if (!rows) {
      rows = new Map((await saved(owner.collectionId)).map((row) => [row.id, row]));
      collections.set(owner.collectionId, rows);
    }
    const changed = queued.get(owner.collectionId)?.find(({ id }) => id === owner.recordId);
    const row = changed ?? rows.get(owner.recordId);
    if (!row || !isOnSite(owner.collectionId, changed ? { liveValues: isLeaving(changed) ? null : changed.values } : row)) continue;
    idle.add(rule.id);
    if (changed || shownStatus(owner.collectionId, row) !== "queued_to_unpublish") retired.push(rule.id);
  }
  return { idle, retired };
}

/** Load live snapshots only for collections with linked rules. Legacy manual
 * rules keep their existing behavior without loading extra collections. */
export async function liveRedirects() {
  const records = await findRecords("redirect-rules", () => true);
  const prefixes = sitePrefixes();
  const known = new Set(siteCollectionRegistry().map(({ id }) => id).filter(isCollectionEnabled));
  const ids = new Set<string>();
  for (const record of records) {
    const [kind, id] = String(record.values.ruleId).split(":");
    if (kind === "slug" ? prefixes.has(id) : kind === "away" && known.has(id)) ids.add(id);
  }
  const collections: Record<string, CmsRecord[]> = {};
  await Promise.all([...ids].map(async id => {
    collections[id] = (await listPublishedRecords(id, {})).records;
  }));
  return publicRedirects(records, collections);
}

/** Use the exact destination snapshot, whether staging or live. Draft slugs
 * must never reach the public API or hijack a path reused by another page. */
export function publicRedirects(records: CmsRecord[], collections: Record<string, CmsRecord[]>): RedirectRule[] {
  const prefixes = sitePrefixes();
  const pages = new Map<string, string>();
  for (const [id, prefix] of prefixes) {
    for (const row of collections[id] ?? []) {
      if (safeSlug(row.values.slug)) pages.set(prefix + row.values.slug, owner(id, row.id));
    }
  }
  // An unpublished page's address leads on only while that page is off the
  // website. A page from the website's code is on it unless its live settings
  // say otherwise.
  const away = new Map<string, { target: string; statusCode: RedirectStatusCode }>();
  for (const rule of records) {
    const own = awayOwner(rule.values.ruleId);
    if (!own || own.path !== "/" + sourceOf(rule) || pages.has(own.path)) continue;
    const live = collections[own.collectionId]?.find(({ id }) => id === own.recordId);
    const off = isSitePage(own.collectionId) ? live?.values.offline === true : !live;
    if (off) away.set(own.path, { target: String(rule.values.targetUrl), statusCode: statusCodeFrom(rule.values.statusCode) });
  }
  const linked = new Map<string, { page: string; target: string }>();
  for (const rule of records) {
    const [kind, collection, id, slug] = String(rule.values.ruleId).split(":");
    const prefix = prefixes.get(collection);
    if (kind !== "slug" || !prefix || !safeSlug(slug)) continue;
    const path = prefix + slug;
    if (path !== "/" + sourceOf(rule)) continue;
    if (!pages.has(path)) linked.set(path, { page: `slug:${collection}:${id}`, target: String(rule.values.targetUrl) });
  }
  const redirects: RedirectRule[] = [];
  for (const record of records) {
    const sourcePath = String(record.values.sourcePath ?? "");
    let targetUrl = String(record.values.targetUrl ?? "");
    let statusCode = statusCodeFrom(record.values.statusCode);
    if (awayOwner(record.values.ruleId)) {
      if (!away.has("/" + sourceOf(record))) continue;
    } else if (String(record.values.ruleId).startsWith("slug:")) {
      const link = linked.get("/" + sourceOf(record));
      if (!link) continue;
      // After several opted-in renames, flatten the chain to one HTTP hop.
      const seen = new Set<string>();
      while (!seen.has(targetUrl)) {
        const next = linked.get(targetUrl);
        if (!next || next.page !== link.page) break;
        seen.add(targetUrl);
        targetUrl = next.target;
      }
      // An earlier address of an unpublished page goes where that page's visitors go, for just as long.
      const next = away.get(targetUrl);
      if (next) ({ target: targetUrl, statusCode } = next);
      else if (pages.get(targetUrl) !== link.page) continue;
    }
    // Rules still being filled in, and unsafe ones stored earlier, are never served.
    if (!sourcePath.trim() || !targetUrl.trim() || !isSafeRedirectTarget(targetUrl)) continue;
    redirects.push({ sourcePath, targetUrl, statusCode, permanent: isPermanentRedirectCode(statusCode) });
  }
  return redirects;
}
