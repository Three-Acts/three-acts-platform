import { CmsError, type CmsRecordValue, type PageRouteManifest } from "../../domains/cms-schema/index.js";
import { siteKey, workspaceEnv } from "../workspaces.js";

function unavailable(): never {
  throw new CmsError("unavailable", "Couldn’t verify this website’s routes. Check the live build and refresh Pages.");
}

function validPath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && (value === "/" || /^\/[\w-]+(?:\/[\w-]+)*$/.test(value));
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Accept only static defaults published by this site's API-backed build. Never echo extra fields. */
export function parsePageRoutes(value: unknown, site: string, canonicalOrigin: string): PageRouteManifest {
  if (!record(value) || value.version !== 1 || value.source !== "api" || value.site !== site ||
      value.canonicalOrigin !== canonicalOrigin ||
      typeof value.builtAt !== "string" || !Number.isFinite(Date.parse(value.builtAt)) ||
      new Date(value.builtAt).toISOString() !== value.builtAt ||
      typeof value.titleTemplate !== "string" || !Array.isArray(value.routes) || value.routes.length > 4096) unavailable();

  const seen = new Set<string>();
  const routes = value.routes.map((route: unknown) => {
    if (!record(route) || !validPath(route.path) || seen.has(route.path.toLowerCase()) ||
        typeof route.title !== "string" || !route.title.trim() || typeof route.description !== "string") unavailable();
    seen.add(route.path.toLowerCase());
    return { path: route.path, title: route.title, description: route.description, ...(route.offline === true && { offline: true as const }) };
  });
  return { routes, titleTemplate: value.titleTemplate, builtAt: value.builtAt, canonicalOrigin };
}

type PageLink = { pages: { path: string; title: string }[]; pageCount: number; menu: boolean };
/** `prefixes`: where this website puts each collection's own pages, such as /blog/. */
export type PageLinks = { links: Map<string, PageLink>; prefixes: Map<string, string> };

/** What the live build found while it went through its own pages: which of them link to each page. */
export function parsePageLinks(value: unknown, site: string): PageLinks {
  if (!record(value) || value.version !== 1 || value.source !== "api" || value.site !== site ||
      !Array.isArray(value.pages) || !record(value.links) || !record(value.prefixes)) unavailable();
  const pages = value.pages.map((page: unknown) => {
    if (!Array.isArray(page) || typeof page[0] !== "string" || !page[0].startsWith("/") || typeof page[1] !== "string") unavailable();
    return { path: page[0], title: page[1] };
  });
  const prefixes = new Map(Object.entries(value.prefixes).flatMap(([id, prefix]) =>
    typeof prefix === "string" && /^\/(?:[\w-]+\/)*$/.test(prefix) ? [[id, prefix] as const] : []));
  const links = new Map(Object.entries(value.links).map(([path, link]) => {
    if (!record(link) || !Array.isArray(link.from) || !Number.isSafeInteger(link.count)) unavailable();
    return [path, {
      pages: link.from.flatMap((index: unknown) => typeof index === "number" && pages[index] ? [pages[index]] : []),
      pageCount: link.count as number,
      menu: link.menu === true
    }];
  }));
  return { links, prefixes };
}

/** Null when there is no live website yet, or it can't say. Unpublishing never waits for this. */
export async function readPageLinks(): Promise<PageLinks | null> {
  const origin = workspaceEnv("PUBLISH_VERIFY_ORIGIN");
  if (!origin) return null;
  try {
    const { readLiveMarker, verificationOrigin } = await import("../publishing/revision.js");
    return parsePageLinks(await readLiveMarker(verificationOrigin(origin), "three-acts-links.json"), siteKey());
  } catch {
    return null;
  }
}

export async function readPageRoutes(): Promise<PageRouteManifest | null> {
  const origin = workspaceEnv("PUBLISH_VERIFY_ORIGIN");
  if (!origin) return null;
  try {
    // This verifier depends on the CMS's guarded DNS lookup. Load it only for discovery.
    const { readLiveMarker, verificationOrigin } = await import("../publishing/revision.js");
    // Always fetch from the serving site, even when published links use a separate brand domain.
    const canonical = verificationOrigin(workspaceEnv("PUBLISH_CANONICAL_ORIGIN") ?? origin);
    return parsePageRoutes(await readLiveMarker(verificationOrigin(origin), "three-acts-pages.json"), siteKey(), canonical.origin);
  } catch {
    unavailable();
  }
}

/** The client may still be displaying the route list from before a rename or retirement. */
export async function requirePageRoute(path: CmsRecordValue | undefined) {
  if (!validPath(path) || !(await readPageRoutes())?.routes.some((route) => route.path === path)) {
    throw new CmsError("validation", "Choose a current website route. Refresh Pages to check the live build.");
  }
}
