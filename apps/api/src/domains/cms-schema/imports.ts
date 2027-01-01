import type { CmsCollection, CmsRecord, CmsRecordValue, MemberRole, PublishStatus } from "./types.js";
import { isUniqueField, uniqueFieldValue } from "./columns.js";
import { namesNoDay, readDateTime } from "./dates.js";
import { redirectSource } from "./redirects.js";

/**
 * Rules the CSV imports outside the CMS's collections share between the
 * browser (preview) and the API (the import itself), so both agree on which
 * rows match, which are skipped and what a value becomes.
 */

/**
 * A page URL as a path, so `https://example.com/about/`, `about` and `/about`
 * all match the page at `/about`. The query and fragment are dropped.
 */
export function normalizePagePath(value: CmsRecordValue | undefined): string {
  let path = typeof value === "string" ? value.trim() : "";
  if (!path) return "";
  path = path.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").replace(/[?#].*$/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/{2,}/g, "/");
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/**
 * The record each row updates, by the `matchField` value (normalized), or
 * null when no record has it. The first record wins if two share a value.
 */
export function matchImportRows(
  records: readonly CmsRecord[],
  matchField: string,
  rows: ReadonlyArray<Record<string, CmsRecordValue>>,
  normalize: (value: CmsRecordValue | undefined) => string = normalizePagePath
): Array<CmsRecord | null> {
  const byValue = new Map<string, CmsRecord>();
  for (const record of records) {
    const key = normalize(record.values[matchField]);
    if (key && !byValue.has(key)) byValue.set(key, record);
  }
  return rows.map((row) => byValue.get(normalize(row[matchField])) ?? null);
}

/**
 * The status an imported update asks for, as an editor's save would: a
 * published record's changes wait as a draft (it stays published if nothing
 * actually changed); unpublished, draft and queued records keep their status.
 */
export function importUpdateStatus(current: PublishStatus): PublishStatus {
  return current === "published" ? "draft" : current;
}

const REDIRECT_CODES = new Set(["301", "302", "307", "308"]);

/**
 * A redirect's status code from a CSV cell: 301, 302, 307 or 308, as a number
 * or with its name ("301 Permanent"); "temporary" means 302. Anything else is
 * permanent (301).
 */
export function redirectStatusCode(raw: string): string {
  const value = raw.trim().toLowerCase();
  const code = value.match(/\b(30[1278])\b/)?.[1];
  if (code && REDIRECT_CODES.has(code)) return code;
  if (/temp/.test(value)) return "302";
  return "301";
}

/**
 * A redirect's From path as redirects store it, without the old website's
 * origin ("https://old.example/caf%C3%A9/" → "café"). One that can't redirect
 * stays as the file has it, for the check to name.
 */
export function redirectSourcePath(raw: string): string {
  const path = raw.trim().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
  return redirectSource(path) ?? path.replace(/^\/+/, "");
}

/**
 * A plausible email address: something@domain.tld, no spaces. The pattern has one way to
 * match any text, so a long made-up address can't keep the server busy.
 */
export function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/.test(value.trim());
}

/** Why a person can't be imported, or null. */
export function personImportProblem(person: { name?: unknown; email?: unknown }): { field: "name" | "email"; message: string } | null {
  if (typeof person.email !== "string" || !person.email.trim()) return { field: "email", message: "Email is required." };
  if (!isEmailAddress(person.email)) return { field: "email", message: `“${person.email.trim()}” isn’t an email address.` };
  if (typeof person.name !== "string" || !person.name.trim()) return { field: "name", message: "Name is required." };
  return null;
}

/** A last day counts in full, so a time some systems write after it says nothing, and must not move it to another day. */
export const withoutTime = (text: string) => text.length > 100 ? text : text.trim().replace(/[T\s,]+(?:at\s+)?(?:\d{1,2}:\d{2}.*|\d{1,2}\s*[ap]\.?m\.?)$/i, "");
/** The text of an optional cell. */
const cellText = (value: unknown) => (value === undefined || value === null ? "" : String(value).trim());
const unreadDate = (problem: "unclear" | "invalid") => (problem === "unclear" ? "must be written year first, such as 2027-02-01" : "must be a date");

/**
 * The website role an imported person gets, by the name or ID it has on this
 * site, and its last day. Null when the row has neither.
 */
export function importedRole(
  person: { role?: unknown; roleEndsOn?: unknown }, roles: readonly MemberRole[]
): { role: string; endsOn?: string } | { problem: { field: "role" | "roleEndsOn"; message: string } } | null {
  const name = cellText(person.role);
  const ends = cellText(person.roleEndsOn);
  if (!name) return ends ? { problem: { field: "roleEndsOn", message: "Role ends needs a role in the same row." } } : null;
  const role = roles.find(({ label }) => label.trim().toLowerCase() === name.toLowerCase()) ?? roles.find(({ id }) => id === name);
  if (!role) {
    const known = roles.length ? `Use ${roles.map(({ label }) => `“${label}”`).join(" or ")} in the file instead, or skip this row.` : "It has none yet.";
    return { problem: { field: "role", message: `This website has no role called “${name}” that you can give people. ${known}` } };
  }
  if (!ends) return { role: role.id };
  const day = withoutTime(ends);
  if (namesNoDay(day)) return { problem: { field: "roleEndsOn", message: "Role ends needs a day, such as 2027-12-31." } };
  const read = readDateTime(day);
  return "iso" in read ? { role: role.id, endsOn: read.iso.slice(0, 10) } : { problem: { field: "roleEndsOn", message: `Role ends ${unreadDate(read.problem)}.` } };
}

/** A date an import keeps (when someone joined, when a form was sent): readable, since 1900 and not in the future. */
export function importedPastDate(value: unknown, timeZone = "UTC", now = Date.now()): { iso: string } | { problem: string } | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return null;
  const read = typeof value === "string" ? readDateTime(value, { timeZone }) : { problem: "invalid" as const };
  if (!("iso" in read)) return { problem: unreadDate(read.problem) };
  const time = Date.parse(read.iso);
  // Today may have begun already where the person is, but not on the site's clock.
  if (time > now + 14 * 60 * 60_000) return { problem: "can’t be in the future" };
  if (time < Date.UTC(1900, 0, 1)) return { problem: "must be after 1900" };
  return { iso: read.iso };
}

/** "Single origin" → "single-origin": the slug a category created by an import gets. */
export function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** What makes two rows the same redirect. */
export const redirectKey = ({ sourcePath, targetUrl, statusCode }: Record<string, CmsRecordValue>) => JSON.stringify([sourcePath, targetUrl, String(statusCode ?? "")]);

/**
 * Splits import rows into those to create and those to skip because one of
 * their unique values (a redirect's source path) already belongs to a record.
 * Duplicates within the file aren't skipped, except a redirect written twice: the unique check still refuses them.
 */
export function withoutExistingUniqueValues<T extends { values: Record<string, CmsRecordValue> }>(
  collection: CmsCollection,
  candidates: readonly T[],
  existing: readonly CmsRecord[]
): { kept: T[]; skipped: number } {
  const fields = collection.fields.filter(isUniqueField);
  if (fields.length === 0) return { kept: [...candidates], skipped: 0 };
  const taken = new Map(fields.map((field) => [field.key, new Set(existing.map((record) => uniqueFieldValue(field, record.values[field.key])).filter((value) => value !== "" && value !== null && value !== undefined))]));
  const seen = new Set<string>();
  const kept = candidates.filter(({ values }) => {
    if (fields.some((field) => taken.get(field.key)?.has(uniqueFieldValue(field, values[field.key])))) return false;
    if (collection.id !== "redirect-rules") return true;
    const key = redirectKey(values);
    return !seen.has(key) && Boolean(seen.add(key));
  });
  return { kept, skipped: candidates.length - kept.length };
}
