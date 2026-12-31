import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectionRegistry } from "./registry.js";
import {
  importUpdateStatus,
  importedPastDate,
  isEmailAddress,
  matchImportRows,
  normalizePagePath,
  importedRole,
  personImportProblem,
  redirectSourcePath,
  redirectStatusCode,
  slugify,
  withoutExistingUniqueValues
} from "./imports.js";
import type { CmsRecord, CmsRecordValue } from "./types.js";

const record = (id: string, values: Record<string, CmsRecordValue>, publishStatus: CmsRecord["publishStatus"] = "published"): CmsRecord => ({
  id,
  values,
  publishStatus,
  createdAt: "2026-12-01T09:00:00.000Z",
  modifiedAt: "2026-12-01T09:00:00.000Z"
});

describe("page settings import", () => {
  it("reads a page URL as its path, however the CSV writes it", () => {
    assert.equal(normalizePagePath("https://old.example/about/?ref=nav#team"), "/about");
    assert.equal(normalizePagePath("about"), "/about");
    assert.equal(normalizePagePath("//docs//getting-started/"), "/docs/getting-started");
    assert.equal(normalizePagePath("https://old.example"), "/");
    assert.equal(normalizePagePath("/"), "/");
    assert.equal(normalizePagePath("  "), "");
    assert.equal(normalizePagePath(undefined), "");
  });

  it("matches each row to the page with its URL, and leaves the rest unmatched", () => {
    const pages = [record("home", { pagePath: "/" }), record("about", { pagePath: "/about" }), record("copy", { pagePath: "/about/" })];
    const matches = matchImportRows(pages, "pagePath", [{ pagePath: "https://old.example/about/" }, { pagePath: "/" }, { pagePath: "/missing" }, {}]);
    assert.deepEqual(matches.map((match) => match?.id ?? null), ["about", "home", null, null]);
  });

  it("keeps a never-published page unpublished and makes other changes drafts", () => {
    assert.equal(importUpdateStatus("not_published"), "not_published");
    assert.equal(importUpdateStatus("published"), "draft");
    assert.equal(importUpdateStatus("queued_to_publish"), "queued_to_publish", "a queued page stays queued");
    assert.equal(importUpdateStatus("draft"), "draft");
  });
});

describe("redirect import", () => {
  it("reads a status code from a number, a label or a word", () => {
    assert.equal(redirectStatusCode("302"), "302");
    assert.equal(redirectStatusCode("308 Permanent"), "308");
    assert.equal(redirectStatusCode("Temporary"), "302");
    assert.equal(redirectStatusCode("permanent"), "301");
    assert.equal(redirectStatusCode("303"), "301");
  });

  it("stores a From path the way redirects already are: no origin, no leading slash", () => {
    assert.equal(redirectSourcePath("/documentation"), "documentation");
    assert.equal(redirectSourcePath("https://old.example/l/bundle/"), "l/bundle");
    assert.equal(redirectSourcePath("https://old.example/?p=12"), "?p=12");
    assert.equal(redirectSourcePath("https://old.example/caf%C3%A9/"), "café");
    assert.equal(redirectSourcePath("/a:b"), "a:b");
    assert.equal(redirectSourcePath("pricing"), "pricing");
  });

  it("skips rows whose unique value is already used and a redirect written twice, but not one address going to two places", () => {
    const redirects = collectionRegistry.find(({ id }) => id === "redirect-rules")!;
    const existing = [record("r1", { sourcePath: "documentation" })];
    const rows = [{ values: { sourcePath: "documentation", targetUrl: "/" } }, ...["/a", "/b", "/a"].map((targetUrl) => ({ values: { sourcePath: "partners", targetUrl } }))];
    const { kept, skipped } = withoutExistingUniqueValues(redirects, rows, existing);
    assert.equal(skipped, 2);
    assert.deepEqual(kept.map(({ values }) => values.targetUrl), ["/a", "/b"]);
  });
});

describe("people and product imports", () => {
  it("needs a name and a real email for each person", () => {
    assert.equal(isEmailAddress("ada@studio.example"), true);
    assert.equal(isEmailAddress("ada@studio"), false);
    for (const email of ["a@b.c", "a@b..c", "a@.b.c", "a.b@c.d.e"]) assert.equal(isEmailAddress(email), true, email);
    for (const email of ["a@.b", "a@b.", "@b.c", "a@b@c.d", "a b@c.d", "a@b c.d", "a@.."]) assert.equal(isEmailAddress(email), false, email);
    assert.deepEqual(personImportProblem({ name: "Ada", email: "" }), { field: "email", message: "Email is required." });
    assert.deepEqual(personImportProblem({ name: "Ada", email: "ada at studio" }), { field: "email", message: "“ada at studio” isn’t an email address." });
    assert.deepEqual(personImportProblem({ name: " ", email: "ada@studio.example" }), { field: "name", message: "Name is required." });
    assert.equal(personImportProblem({ name: "Ada", email: "ada@studio.example" }), null);
  });

  it("answers at once for a long made-up address, which used to hold up every website", () => {
    const started = performance.now();
    assert.equal(isEmailAddress(`a@${".".repeat(500_000)}@`), false);
    assert.ok(performance.now() - started < 1000);
  });

  it("refuses an email or name that isn't text, rather than failing on it", () => {
    assert.equal(personImportProblem({ name: "Odd", email: 42 })?.field, "email");
    assert.equal(personImportProblem({ name: ["x"], email: "x@studio.example" })?.field, "name");
  });

  it("keeps a past date from 1900 on, and says why another isn't kept", () => {
    const now = Date.UTC(2026, 11, 9);
    assert.equal(importedPastDate("", "UTC", now), null);
    assert.deepEqual(importedPastDate("2024-05-01", "UTC", now), { iso: "2024-05-01T00:00:00.000Z" });
    assert.deepEqual(importedPastDate("2024-05-01", "Africa/Johannesburg", now), { iso: "2024-04-30T22:00:00.000Z" });
    assert.deepEqual(importedPastDate("soon", "UTC", now), { problem: "must be a date" });
    // Today, in a country where it is already tomorrow in UTC terms.
    assert.deepEqual(importedPastDate("2026-12-10", "UTC", now + 23 * 60 * 60_000), { iso: "2026-12-10T00:00:00.000Z" });
    assert.deepEqual(importedPastDate("2027-01-01", "UTC", now), { problem: "can’t be in the future" });
    assert.deepEqual(importedPastDate("1899-12-31", "UTC", now), { problem: "must be after 1900" });
    assert.deepEqual(importedPastDate("0000-01-01", "UTC", now), { problem: "must be a date" });
    assert.deepEqual(importedPastDate("2024-02-30", "UTC", now), { problem: "must be a date" });
    assert.deepEqual(importedPastDate("01/02/2024", "UTC", now), { problem: "must be written year first, such as 2027-02-01" });
  });

  it("reads a person's role by its name or ID, with its last day, and says which one this website doesn't have", () => {
    const roles = [{ id: "gold-member", label: "Gold" }, { id: "basic", label: "Basic" }];
    assert.equal(importedRole({ role: " ", roleEndsOn: "" }, roles), null);
    assert.deepEqual(importedRole({ role: " GOLD " }, roles), { role: "gold-member" });
    for (const day of ["2027-03-31", "31 March 2027", "2027-03-31T00:00:00.000Z", "2027-03-31T00:00:00+02:00", "2027-03-31 23:59:59", "31 March 2027 at 00:30"]) assert.deepEqual(importedRole({ role: "basic", roleEndsOn: day }, roles), { role: "basic", endsOn: "2027-03-31" });
    const problem = (role: unknown, roleEndsOn?: unknown, known = roles) => {
      const read = importedRole({ role, roleEndsOn }, known);
      return read && "problem" in read ? read.problem.message : read;
    };
    assert.equal(problem("Silver"), "This website has no role called “Silver” that you can give people. Use “Gold” or “Basic” in the file instead, or skip this row.");
    assert.equal(problem("Silver", "", []), "This website has no role called “Silver” that you can give people. It has none yet.");
    assert.equal(problem("", "2027-03-31"), "Role ends needs a role in the same row.");
    assert.equal(problem("Gold", "2027-02-31"), "Role ends must be a date.");
    for (const month of ["December 2027", "Dec-2027", "2027-12", "2028", "2028 00:00"]) assert.equal(problem("Gold", month), "Role ends needs a day, such as 2027-12-31.", month);
    assert.equal(problem("Gold", " ".repeat(100_000) + "x"), "Role ends must be a date.");
    assert.equal(problem("Gold", "Dec" + " ".repeat(90_000) + "x"), "Role ends must be a date.");
    // A role's name wins over another role's hidden ID.
    assert.deepEqual(importedRole({ role: "basic" }, [{ id: "basic", label: "Old" }, { id: "b2", label: "Basic" }]), { role: "b2" });
    assert.equal(problem("Gold", "01/02/2027"), "Role ends must be written year first, such as 2027-02-01.");
  });

  it("slugs a new category's name", () => {
    assert.equal(slugify("Single Origin"), "single-origin");
    assert.equal(slugify("Café & Crème"), "cafe-creme");
    assert.equal(slugify("  --  "), "");
  });
});
