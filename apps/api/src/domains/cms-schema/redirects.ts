import { planRedirects, previousArticleSlugs, RedirectConflict, toRedirectRule } from "../../contracts/content/index.js";
import { CmsError } from "./errors.js";
import { isLeaving } from "./publish-model.js";
import { awayOwner } from "./unpublish.js";
import type { CmsRecord } from "./types.js";

function invalidRoute(error: unknown, field: string): never {
  if (!(error instanceof RedirectConflict)) throw error;
  throw new CmsError("validation", error.message, { details: { field } });
}

/** A rename may claim only the last published address. New records cannot inherit a copy's aliases. */
export function articleHistory(values: CmsRecord["values"], previous?: CmsRecord["values"], live?: CmsRecord["values"] | null) {
  if (!previous) return "";
  try {
    const allowed = previousArticleSlugs((live ?? previous).previousSlugs);
    const requested = previousArticleSlugs(values.previousSlugs);
    const current = String(live?.slug ?? "").trim();
    const next = String(values.slug ?? "").trim();
    if (current && current !== next && requested.includes(current)) allowed.push(current);
    if (requested.some((slug) => slug !== current && !allowed.includes(slug))) {
      throw new RedirectConflict("Only the article’s previous live addresses can redirect here.");
    }
    const history = allowed.filter((slug) => slug !== next);
    return history.length ? JSON.stringify(history) : "";
  } catch (error) {
    return invalidRoute(error, "slug");
  }
}

/** The website's own addresses, which a redirect can't take over. */
const RESERVED_PATHS = /^\/(?:api|_astro|_vercel|index\.html$|\.well-known|robots\.txt|llms\.txt|sitemap\.xml|three-acts-(?:(?:publication|staging|pages)\.json|thumbnail\.jpg))(?:\/|$)/i;

/** A target that can't point somewhere unexpected: no control characters, backslashes or leading "//". */
export function isSafeRedirectTarget(target: string): boolean {
  return !/\p{Cc}|\\|^\/\//u.test(target.trim());
}

const SITE = "https://site.invalid";

// What part of an old address may hold once decoded: letters of any script, numbers and everyday symbols.
const PATH_PART = /^(?:[\w .~!$&'()+,;=@%[\]{}-]|[^\p{ASCII}\p{C}\p{Z}\uFFFD]|\p{Join_Control})+$/u;
const QUERY_PART = /^[^\p{C}\\\uFFFD]+$/u;
/** A host tests at most this many conditions for one redirect. */
const MAX_QUERY_PARTS = 16;

/** A path without its outer slashes and with readable letters, composed as in the pages of a website ("" for the home page), or null when a page can't have it. */
function readablePath(path: string): string | null {
  try {
    const parts = new URL("/" + path.replace(/^\/+/, ""), SITE).pathname.replace(/^\/|\/+$/g, "").split("/").map(decodeURIComponent);
    if (parts.join("") && !parts.every((part) => PATH_PART.test(part))) return null;
    return parts.map((part) => part.replace(/[ %]/g, encodeURIComponent)).join("/").normalize("NFC");
  } catch {
    return null;
  }
}

/** A path as redirects and `slugAddress` write it, so `/caf%C3%A9/` and `/café` are one page. */
export function redirectPath(path: string): string {
  return "/" + (readablePath(path) ?? path.replace(/^\/+|\/+$/g, ""));
}

/**
 * An old address in the one form redirects store, or null when a website could
 * never redirect it. `/caf%c3%a9/`, `café` and `/caf%C3%A9` are one address,
 * and so are `/a?x=1&y=2` and `/a?y=2&x=1`.
 */
export function redirectSource(raw: string): string | null {
  const [path, query, more] = raw.trim().split("?");
  const source = readablePath(path);
  if (source === null || more !== undefined || /[#\\\p{Cc}]/u.test(raw.trim()) || RESERVED_PATHS.test("/" + source)) return null;
  if (query === undefined) return source || null;
  const params = new URLSearchParams(query);
  params.sort();
  const pairs = [...params];
  if (!pairs.length || pairs.length > MAX_QUERY_PARTS || new Set(params.keys()).size < pairs.length || !pairs.flat().every((part) => QUERY_PART.test(part))) return null;
  return source + "?" + pairs.map((pair) => pair.map((part) => part.replace(/[ #%&+=?]/g, encodeURIComponent)).join("=")).join("&");
}

/** The address of a page under a route such as `/shop/`, as redirects name it. Null for a slug no redirect can carry. */
export function slugAddress(prefix: string, slug: unknown): string | null {
  if (typeof slug !== "string" || !slug || slug.startsWith(".") || slug.length > 255 || /[/\\?%$]/.test(slug)) return null;
  const source = redirectSource(prefix + slug);
  return source && "/" + source;
}

/** Relative targets are resolved against the source, as the SDK does before a website reads them. */
function canRedirectTo(target: string, from: string): boolean {
  const destination = target.trim();
  if (!isSafeRedirectTarget(destination) || !URL.canParse(destination, SITE)) return false;
  const url = new URL(destination, new URL(from, SITE));
  const written = url.origin === SITE && !URL.canParse(destination) ? url.pathname + url.search + url.hash : destination;
  return !url.username && !url.password && /^(?:\/(?!\/)|https?:\/\/[^/])/i.test(written) && !/[\s$]|%0[ad]/i.test(written);
}

/**
 * Checks the paths an editor has just written. Blank is allowed, because a rule
 * is added first and filled in afterwards, and unchanged values are left alone.
 */
export function validateRedirectPaths(values: CmsRecord["values"], previous?: CmsRecord["values"]): void {
  const changed = (key: string) => values[key] === previous?.[key] ? "" : String(values[key] ?? "").trim();
  const source = redirectSource(String(values.sourcePath ?? ""));
  if (changed("sourcePath") && !source) {
    throw new CmsError("validation", "Source path must be a page address on this website, such as /old-page or /index.php?page=2. It can’t contain # : * \\ \" < > ^ | or a second question mark, and each part after a question mark needs a name and a value. The home page and the website’s own files can’t be redirected.", { details: { field: "sourcePath" } });
  }
  const target = String(values.targetUrl ?? "").trim();
  // A relative target is read from the source path.
  const [path, query] = ("/" + (source ?? "")).split("?");
  if (changed("targetUrl") && !canRedirectTo(target, path)) {
    throw new CmsError("validation", "Target URL must be a path such as /new-page or an https:// address, without backslashes, $ or line breaks, and can’t start with //.", { details: { field: "targetUrl" } });
  }
  // The part after a question mark goes along to the target, so the same page would send visitors to itself for ever.
  const to = query && (changed("sourcePath") || changed("targetUrl")) && target ? URL.parse(target, SITE + path) : null;
  if (to?.origin === SITE && "/" + readablePath(to.pathname) === path) {
    throw new CmsError("validation", "Target URL must be a different page from the source path, or the redirect would never end.", { details: { field: "targetUrl" } });
  }
}

type Row = Pick<CmsRecord, "values" | "publishStatus"> & Partial<Pick<CmsRecord, "id" | "liveValues">>;

/** Rows here are the effective snapshots for a single release, including only its reviewed changes. */
export function validateArticleRoutes(articles: readonly Row[], redirects: readonly Row[], site?: string, field = "slug") {
  try {
    const routes = articles.map(({ values, publishStatus }) => ({
      title: String(values.title ?? ""),
      slug: String(values.slug ?? "").trim(),
      previousSlugs: previousArticleSlugs(values.previousSlugs),
      queued: publishStatus === "queued_to_publish"
    })).filter(({ slug }) => slug);
    // A generated rule is dormant while its source is still an article
    // (or has been reclaimed), and one for an unpublished article while that
    // article is live. Manual rules must never hide a page.
    const pages = new Set(routes.map(({ slug }) => redirectSource("blog/" + slug) ?? "blog/" + slug));
    const ids = new Set(articles.map(({ id }) => id));
    const rules = redirects.flatMap((record) => {
      const rule = toRedirectRule(record);
      if (!rule) return [];
      const away = awayOwner(record.values.ruleId);
      if (away?.collectionId === "articles" && ids.has(away.recordId)) return [];
      if ((away || String(record.values.ruleId).startsWith("slug:articles:")) && pages.has(rule.sourcePath.replace(/^\/+/, ""))) return [];
      return [rule];
    });
    planRedirects(rules, routes, site);
  } catch (error) {
    invalidRoute(error, field);
  }
}

/** Data rules take effect immediately. They must also leave the reviewed queue publishable. */
export function validateRouteChanges(
  collectionId: string, candidates: readonly Row[], articles: readonly CmsRecord[], redirects: readonly CmsRecord[], site?: string
) {
  const rulesChanged = collectionId === "redirect-rules";
  if (!rulesChanged && (collectionId !== "articles" || !candidates.some(({ publishStatus }) => publishStatus === "queued_to_publish"))) return;
  const replacing = new Set(candidates.map((row) => row.id));
  const rules = rulesChanged
    ? [...redirects.filter((row) => !replacing.has(row.id)), ...candidates]
    : redirects;
  const proposed = rulesChanged ? articles : [...articles.filter((row) => !replacing.has(row.id)), ...candidates];
  const live = (article: Row) => article.liveValues ? [{ id: article.id, values: article.liveValues, publishStatus: "published" as const }] : [];
  const effective = proposed.flatMap((article) => article.publishStatus === "queued_to_publish" ? [article]
    : isLeaving(article) ? [] : live(article));
  validateArticleRoutes(effective, rules, site, rulesChanged ? "targetUrl" : "slug");
  if (rulesChanged && articles.some((row) => row.publishStatus === "queued_to_publish" || isLeaving(row))) {
    validateArticleRoutes(articles.flatMap(live), rules, site, "targetUrl");
  }
}
