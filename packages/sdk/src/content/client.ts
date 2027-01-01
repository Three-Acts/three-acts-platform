import { absoluteApiUrl, websiteHeaders, type WebsiteIdentity } from "../scope.js";
import { parseImageGallery } from "../cms/images.js";
import { localizeValues } from "../cms/translations.js";
import { contentApiPaths, type CmsRecord } from "../cms/contracts.js";
import { createApiClient } from "../transport/api-client.js";
import { ApiRequestError, isRecord, readApiData } from "../transport/response.js";
import type { Article, ArticleCategory, Author, Faq, PageSettings, RecordMapper, RedirectRule, SiteSettings, Testimonial } from "./models.js";
import {
  sortArticleCategories,
  sortArticles,
  sortFaqs,
  sortTestimonials,
  toArticle,
  toArticleCategory,
  toAuthor,
  toFaq,
  toPageSettings,
  toSiteSettings,
  toTestimonial
} from "./mappers.js";

const PAGE_SIZE = 200;
const PRODUCTS_COLLECTION_ID = "products";
const PRODUCT_CATEGORIES_COLLECTION_ID = "product-categories";
const SITE_SETTINGS_COLLECTION_ID = "site-settings";
const PAGE_SETTINGS_COLLECTION_ID = "page-settings";

/**
 * A minimal `fetch`-shaped function: takes a fully-qualified URL, returns
 * something `Response`-like. The global `fetch` satisfies this on its own;
 * tests and `createSeedContentFetch()` pass a lighter stand-in.
 */
export type ContentFetch = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Reads every item in one of the website's languages. Whatever isn't translated keeps the original. */
export type ContentLanguage = { language?: string };

type ListRecordsResultBody = { records: CmsRecord[]; total: number };
type ContentRequest = (path: `/${string}`) => Promise<unknown>;

type ProjectSource = Readonly<{ workspace: string; readerSite: string; sourceSite: string }>;
const projectSources = new WeakMap<CmsRecord, { source: ProjectSource; media: Set<string> }>();

/**
 * Returns the server-approved source only for a media URL in the original
 * published project record. Copies and edited values grant no additional URLs.
 */
export function projectMediaSource(record: CmsRecord, url: string): ProjectSource | undefined {
  const provenance = projectSources.get(record);
  return provenance?.media.has(url) ? provenance.source : undefined;
}

function tagProjectPage(body: unknown, records: CmsRecord[], reader: WebsiteIdentity): string | undefined {
  // Older APIs still support text-only project content.
  if (!isRecord(body) || body.sourceSite === undefined) return;
  const { sourceSite, mediaFields = [] } = body;
  if (typeof sourceSite !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sourceSite) || sourceSite.length > 48 ||
      !Array.isArray(mediaFields) || !mediaFields.every((field) => typeof field === "string")) {
    throw new ApiRequestError("unreadable", "unreadable_response", "The API returned invalid project provenance.");
  }

  const source = Object.freeze({ workspace: reader.workspace, readerSite: reader.site ?? "main", sourceSite });
  for (const record of records) {
    const media = new Set<string>();
    for (const field of mediaFields) {
      const value = record.values[field];
      if (typeof value !== "string") continue;
      if (value.startsWith("https://")) media.add(value);
      else for (const item of parseImageGallery(value)) media.add(item.src);
    }
    projectSources.set(record, { source, media });
  }
  return sourceSite;
}

function isCmsRecord(value: unknown): value is CmsRecord {
  return isRecord(value) && typeof value.id === "string" && typeof value.createdAt === "string" &&
    typeof value.modifiedAt === "string" && isRecord(value.values) &&
    (value.publishStatus === "published" || value.publishStatus === "draft" ||
      value.publishStatus === "queued_to_publish" || value.publishStatus === "queued_to_unpublish" || value.publishStatus === "not_published");
}

function readRecordsPage(body: unknown, publishedOnly: boolean, language?: string): ListRecordsResultBody {
  if (!isRecord(body) || typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0 ||
      !Array.isArray(body.records) || !body.records.every(isCmsRecord)) {
    throw new ApiRequestError("unreadable", "unreadable_response", "The API returned an invalid content page.");
  }
  if (!publishedOnly) {
    return { records: body.records.map((record) => ({ ...record, values: localizeValues(record.values, language) })), total: body.total };
  }
  const records = body.records.map((record) => {
    if (record.publishStatus !== "published") {
      throw new ApiRequestError("unreadable", "unreadable_response", "The published content endpoint returned an unpublished record.");
    }
    const { id, publishStatus, createdAt, modifiedAt, values } = record;
    return { id, publishStatus, createdAt, modifiedAt, values: localizeValues(values, language) };
  });
  return { records, total: body.total };
}

/** Fetches every page of a public content collection, following `total` until exhausted. */
async function fetchAllRecords(
  request: ContentRequest,
  path: `/${string}`,
  publishedOnly: boolean,
  language?: string,
  sort?: { key: string; direction: "asc" | "desc" },
  projectReader?: WebsiteIdentity,
  expectedSourceSite?: string
): Promise<CmsRecord[]> {
  const records: CmsRecord[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let sourceSite: string | undefined;

  while (records.length < total) {
    const params = new URLSearchParams();
    if (sort) {
      params.set("sortKey", sort.key);
      params.set("sortDirection", sort.direction);
    }
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(offset));

    const body = await request(`${path}?${params}`);
    const data = readRecordsPage(body, publishedOnly, language);
    if (projectReader) {
      const source = tagProjectPage(body, data.records, projectReader);
      if (expectedSourceSite !== undefined && source !== expectedSourceSite) {
        throw new ApiRequestError("unreadable", "project_source_mismatch", "Check the configured source of the shared collection and rebuild.");
      }
      if (offset && source !== sourceSite) {
        throw new ApiRequestError("unreadable", "unreadable_response", "The shared content source changed during pagination.");
      }
      sourceSite = source;
    }
    const page = data.records;
    // A shifted or truncated page cannot be cached as a complete build.
    if ((offset > 0 && total !== data.total) || offset + page.length > data.total ||
        (page.length === 0 && offset < data.total)) {
      throw new ApiRequestError("unreadable", "unreadable_response", "The API returned inconsistent content pagination.");
    }
    for (const { id } of page) {
      if (!id || seen.has(id)) {
        throw new ApiRequestError("unreadable", "unreadable_response", "The API returned a missing or duplicate content ID.");
      }
      seen.add(id);
    }
    total = data.total;
    records.push(...page);
    offset += page.length;
  }

  return records;
}

export type ContentClient = {
  listArticles(): Promise<Article[]>;
  getArticle(slug: string): Promise<Article | null>;
  listAuthors(): Promise<Author[]>;
  listArticleCategories(): Promise<ArticleCategory[]>;
  listFaqs(): Promise<Faq[]>;
  listTestimonials(): Promise<Testimonial[]>;
  /** Raw records of any collection served by the public content route, paginated and cached. */
  listRecords(collectionId: string): Promise<CmsRecord[]>;
  /** `listRecords` run through a typed mapper; records the mapper maps to `null` are skipped with a `console.warn`. */
  list<T>(collectionId: string, mapper: RecordMapper<T>): Promise<T[]>;
  /** Pass `toProduct` from `@three-acts/sdk/commerce` or omit the mapper for raw records. */
  listProducts<T = CmsRecord>(mapper?: RecordMapper<T>): Promise<T[]>;
  getProduct<T = CmsRecord>(slug: string, mapper?: RecordMapper<T>): Promise<T | null>;
  listProductCategories<T = CmsRecord>(mapper?: RecordMapper<T>): Promise<T[]>;
  getSiteSettings(): Promise<SiteSettings | null>;
  listPageSettings(): Promise<PageSettings[]>;
  listRedirects(): Promise<RedirectRule[]>;
};

export type PublishedContentClient = ContentClient & {
  /** Read an opt-in collection from the current website's project in the API. */
  listProjectRecords(collectionId: string, expectedSourceSite?: string): Promise<CmsRecord[]>;
};

function warnSkipped(collectionId: string, recordId: string): void {
  console.warn(`[@three-acts/sdk/content] skipping record "${recordId}" in "${collectionId}" — the mapper returned null.`);
}

function resolveFetch(explicit: ContentFetch | undefined): ContentFetch {
  if (explicit) {
    return explicit;
  }
  if (typeof fetch === "function") {
    return fetch as ContentFetch;
  }
  throw new Error("@three-acts/sdk/content: no `fetch` was provided and no global `fetch` is available.");
}

export function createContentClient(options: { origin: string; fetch?: ContentFetch } & ContentLanguage): ContentClient {
  const origin = options.origin.replace(/\/+$/, "");
  const fetchImpl = resolveFetch(options.fetch);
  return makeContentClient(async (path) => {
    const url = `${origin}/api${path}`;
    try {
      return await readApiData(await fetchImpl(url));
    } catch (error) {
      if (error instanceof ApiRequestError) {
        // This client runs in builds, so its message carries the detail a visitor would not be shown.
        const detail = error.kind === "unreadable" && error.cause instanceof Error ? error.cause.message : error.message;
        throw new ApiRequestError(error.kind, error.code, `${url} — ${error.code}: ${detail}`, error.status, error.details,
          { cause: error.cause ?? error });
      }
      throw new ApiRequestError("network", "network_error", `The API could not be reached at ${url}.`, undefined, undefined, { cause: error });
    }
  }, false, options.language);
}

function makeContentClient(request: ContentRequest, publishedOnly: boolean, language?: string, reader?: WebsiteIdentity): PublishedContentClient {
  // Raw-record fetches are cached per collection id; every typed listX below
  // shares that cache instead of re-fetching the same collection.
  const recordsCache = new Map<string, Promise<CmsRecord[]>>();
  let redirectsCache: Promise<RedirectRule[]> | undefined;

  function loadPath(path: `/${string}`, sort?: { key: string; direction: "asc" | "desc" }, projectReader?: WebsiteIdentity, expectedSourceSite?: string): Promise<CmsRecord[]> {
    const cacheKey = expectedSourceSite === undefined ? path : JSON.stringify([path, expectedSourceSite]);
    const cached = recordsCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const promise = fetchAllRecords(request, path, publishedOnly, language, sort, projectReader, expectedSourceSite).catch((error: unknown) => {
      if (recordsCache.get(cacheKey) === promise) recordsCache.delete(cacheKey);
      throw error;
    });
    recordsCache.set(cacheKey, promise);
    return promise;
  }

  const loadRecords = (collectionId: string, sort?: { key: string; direction: "asc" | "desc" }) =>
    loadPath(contentApiPaths.records(collectionId), sort);

  async function listMapped<T>(collectionId: string, mapper: RecordMapper<T>, sort?: { key: string; direction: "asc" | "desc" }): Promise<T[]> {
    const records = await loadRecords(collectionId, sort);
    const mapped: T[] = [];
    for (const record of records) {
      const value = mapper(record);
      if (value === null) {
        warnSkipped(collectionId, record.id);
        continue;
      }
      mapped.push(value);
    }
    return mapped;
  }

  async function listArticles(): Promise<Article[]> {
    const articles = await listMapped("articles", toArticle, { key: "publishedAt", direction: "desc" });
    return sortArticles(articles);
  }

  async function listPageSettings(): Promise<PageSettings[]> {
    const records = await loadRecords(PAGE_SETTINGS_COLLECTION_ID);
    const mapped: PageSettings[] = [];
    for (const record of records) {
      const value = toPageSettings(record);
      if (value) {
        mapped.push(value);
      }
    }
    return mapped;
  }

  async function listRedirects(): Promise<RedirectRule[]> {
    if (redirectsCache) {
      return redirectsCache;
    }
    const promise = request("/content/redirects").then((data) => {
      if (!isRecord(data) || !Array.isArray(data.redirects)) {
        throw new ApiRequestError("unreadable", "unreadable_response", "The API returned an invalid redirects list.");
      }
      return data.redirects as RedirectRule[];
    }).catch((error: unknown) => {
      if (redirectsCache === promise) redirectsCache = undefined;
      throw error;
    });
    redirectsCache = promise;
    return promise;
  }

  return {
    listArticles,
    async getArticle(slug) {
      const articles = await listArticles();
      return articles.find((article) => article.slug === slug) ?? null;
    },
    async listAuthors() {
      return listMapped("authors", toAuthor);
    },
    async listArticleCategories() {
      const categories = await listMapped("article-categories", toArticleCategory);
      return sortArticleCategories(categories);
    },
    async listFaqs() {
      const faqs = await listMapped("faqs", toFaq);
      return sortFaqs(faqs);
    },
    async listTestimonials() {
      const testimonials = await listMapped("testimonials", toTestimonial);
      return sortTestimonials(testimonials);
    },
    async listRecords(collectionId) {
      return loadRecords(collectionId);
    },
    async listProjectRecords(collectionId, expectedSourceSite) {
      return loadPath(contentApiPaths.projectRecords(collectionId), undefined, reader, expectedSourceSite);
    },
    list: listMapped,
    async listProducts<T = CmsRecord>(mapper?: RecordMapper<T>): Promise<T[]> {
      if (!mapper) {
        return (await loadRecords(PRODUCTS_COLLECTION_ID)) as unknown as T[];
      }
      return listMapped(PRODUCTS_COLLECTION_ID, mapper);
    },
    async getProduct<T = CmsRecord>(slug: string, mapper?: RecordMapper<T>): Promise<T | null> {
      const records = await loadRecords(PRODUCTS_COLLECTION_ID);
      const record = records.find((item) => {
        const value = item.values.slug;
        return typeof value === "string" && value.trim() === slug;
      });
      if (!record) {
        return null;
      }
      if (!mapper) {
        return record as unknown as T;
      }
      return mapper(record);
    },
    async listProductCategories<T = CmsRecord>(mapper?: RecordMapper<T>): Promise<T[]> {
      if (!mapper) {
        return (await loadRecords(PRODUCT_CATEGORIES_COLLECTION_ID)) as unknown as T[];
      }
      return listMapped(PRODUCT_CATEGORIES_COLLECTION_ID, mapper);
    },
    async getSiteSettings() {
      const records = await loadRecords(SITE_SETTINGS_COLLECTION_ID);
      const record = records[0];
      return record ? toSiteSettings(record) : null;
    },
    listPageSettings,
    listRedirects
  };
}


/** Build-time client for the public published snapshots of one website. */
export function createPublishedContent(options: WebsiteIdentity & ContentLanguage & {
  origin: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): PublishedContentClient {
  websiteHeaders(options);
  const apiUrl = absoluteApiUrl(options.origin);
  if (apiUrl.pathname !== "/") throw new Error("Use the API origin without a path for published content.");
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const { apiFetch } = createApiClient({
    baseUrl: `${apiUrl.origin}/api`,
    workspace: options.workspace,
    site: options.site,
    timeoutMs: options.timeoutMs,
    fetch: (input, init) => fetchImpl(input, { ...init, credentials: "omit" })
  });
  return makeContentClient(apiFetch, true, options.language, { workspace: options.workspace, site: options.site });
}
