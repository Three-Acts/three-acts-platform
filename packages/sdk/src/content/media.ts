import type { CmsRecord, CmsRecordValue } from "../cms/contracts.js";
import { imageSrc } from "../cms/images.js";
import { projectMediaSource } from "./client.js";

export type MediaDelivery = { origin: string; workspace: string; site?: string };
export type MediaResolution =
  | { url: string; reason?: never }
  | { url?: never; reason: "missing" | "configuration" | "unapproved-record" | "untrusted-origin" | "wrong-site" | "invalid-url" };

/**
 * Resolve a URL, stored media field or parsed media object. Pass the original
 * listProjectRecords result for shared media. A failed provenance check
 * never falls back to the reader's local namespace.
 */
export function resolveMediaUrl(
  value: CmsRecordValue | { src: string },
  { origin, workspace, site = "main" }: MediaDelivery,
  projectRecord?: CmsRecord
): MediaResolution {
  // Keep plain URLs byte-for-byte for the provenance check. A typed field
  // on the original record is a JSON string, including for files and videos.
  const source = typeof value === "string" && !value.trimStart().startsWith("{") ? value : imageSrc(value);
  if (!source) return { reason: "missing" };
  if (!origin || !workspace || !site) return { reason: "configuration" };
  if (projectRecord) {
    const approved = projectMediaSource(projectRecord, source);
    if (!approved || approved.workspace !== workspace || approved.readerSite !== site) return { reason: "unapproved-record" };
    site = approved.sourceSite;
  }
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password) return { reason: "untrusted-origin" };
    if (/%(?:2f|5c|25)/i.test(url.pathname)) return { reason: "invalid-url" };
    const path = decodeURIComponent(url.pathname);
    const prefix = site === "main" ? `/${workspace}/` : `/${workspace}/sites/${site}/`;
    if (!path.startsWith(prefix) || path.length <= prefix.length || (site === "main" && path.startsWith(`${prefix}sites/`))) {
      return { reason: "wrong-site" };
    }
    return { url: url.href };
  } catch {
    return { reason: "invalid-url" };
  }
}
