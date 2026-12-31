import { setTimeout as wait } from "node:timers/promises";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import type { VercelRequest } from "@vercel/node";
import {
  AgencyError,
  applyCommand,
  findPerson,
  projectForSite,
  recordPublish,
  touchLastActive,
  type AgencyDocument,
  type Command,
  type CommandContext,
  type Invitation,
  type Person
} from "../../domains/agency/index.js";
import { getAuthSecret } from "../auth/config.js";
import { authenticate, cmsPerson } from "../auth/sessions.js";
import { resolveDataDir } from "../cms/file-store.js";
import { ApiError } from "../http.js";
import { MAIN_SITE_SLUG, currentSite, currentWorkspace, environmentPrefix, isHosted, sharedCms, siteDatabaseOrigin, type Scope } from "../workspaces.js";
import { importAgencyFromEnvironment } from "./import.js";
import { FileAgencyStore, MemoryAgencyStore, SupabaseAgencyStore, type AgencyStore, type StoredAgency } from "./store.js";

/** Reads within this window reuse the last document; a write replaces it at once. */
const CACHE_MS = 5_000;
/** Source gives up on a write after 20 seconds, so nothing starts again after this. */
const RETRY_MS = 10_000;
/** For notes that nobody waits for, such as "last active". */
const BEST_EFFORT_MS = 1_500;
const LAST_ACTIVE_GAP_MS = 5 * 60 * 1000;

let store: AgencyStore | undefined;
let testStore: AgencyStore | undefined;
let cache: { stored: StoredAgency; at: number } | undefined;

function agencyStore(): AgencyStore {
  if (testStore) return testStore;
  if (store) return store;
  const url = process.env.AGENCY_SUPABASE_URL;
  const key = process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY;
  if (url || key) {
    if (!url || !key) {
      throw new ApiError(503, "agency_unconfigured", "Set both AGENCY_SUPABASE_URL and AGENCY_SUPABASE_SERVICE_ROLE_KEY.");
    }
    store = new SupabaseAgencyStore(url, key);
    return store;
  }
  if (isHosted()) {
    throw new ApiError(503, "agency_unconfigured", "Hosted deployments keep the agency in Supabase. Set AGENCY_SUPABASE_URL and AGENCY_SUPABASE_SERVICE_ROLE_KEY.");
  }
  const kind = process.env.AGENCY_STORE;
  if (kind === "memory") store = new MemoryAgencyStore();
  else if (kind === "file") store = new FileAgencyStore(path.join(resolveDataDir(), "_agency"));
  else throw new ApiError(503, "agency_unconfigured", "Set AGENCY_STORE to file or memory, or configure AGENCY_SUPABASE_URL.");
  console.info(`[agency] store: ${store.kind}`);
  return store;
}

export async function requireSchemaGuard() {
  const target = agencyStore();
  if (!(target instanceof SupabaseAgencyStore) || !await target.schemaGuardsInstalled()) {
    throw new ApiError(503, "schema_guard_required", "Apply schema/shared/008_dashboard.sql to the shared database first.");
  }
}

export function agencyStoreKind(): AgencyStore["kind"] {
  return agencyStore().kind;
}

/** Test seam: replaces the store and clears the cache. Pass `undefined` to restore normal resolution. */
export function setAgencyStoreForTests(next: AgencyStore | undefined): void {
  testStore = next;
  store = undefined;
  cache = undefined;
}

/**
 * The stored document. The first read of an empty store imports
 * `CMS_WORKSPACES`/`CMS_EDITORS` once; concurrent first reads race on an
 * insert-if-absent and the loser reads the winner's document.
 */
export async function loadAgency(options: { fresh?: boolean } = {}): Promise<StoredAgency> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.stored;
  const target = agencyStore();
  const started = Date.now();
  let stored = await target.read(cache?.stored).catch(() => {
    throw new ApiError(503, "agency_unavailable", "This is temporarily unavailable. Try again in a moment.");
  });
  if (Date.now() - started >= 1000) console.warn("[agency] slow directory read", { elapsedMs: Date.now() - started });
  if (!stored) {
    // A shared Supabase store may be reached from a laptop too, so it never guesses the owner.
    const doc = await importAgencyFromEnvironment(new Date().toISOString(), { requireOwnerEmail: target.kind === "supabase" });
    const version = await target.write(doc, null);
    stored = version === null ? await target.read() : { doc, version };
    if (!stored) throw new Error("The agency store didn't keep its first document.");
    if (version !== null) console.info(`[agency] imported ${doc.workspaces.length} workspaces and ${doc.people.length} people from the environment.`);
  }
  cache = { stored, at: Date.now() };
  return stored;
}

function commandContext(actorId: string): CommandContext {
  return {
    actorId,
    now: new Date().toISOString(),
    newId: (prefix) => `${prefix}-${randomUUID()}`,
    newNonce: () => randomBytes(18).toString("base64url"),
    allowLocalHttp: !isHosted()
  };
}

/** Runs a read-only command (one that only checks access) against a loaded document, without writing. */
export function queryAgency<TInput, TResult>(doc: AgencyDocument, command: Command<TInput, TResult>, actorId: string, input: TInput): TResult {
  return applyCommand(doc, command, commandContext(actorId), input).result;
}

type Written = { doc: AgencyDocument; result: unknown };
type Waiting = { apply: (doc: AgencyDocument) => Written; until: number; resolve: (written: Written) => void; reject: (error: unknown) => void };

/** Writes in this process that wait for the document. */
const waiting: Waiting[] = [];
let writing = false;

/** Stores everything that waits in one write. */
async function writeWaiting(): Promise<void> {
  writing = true;
  let alone = 0;
  for (let pause = 25; waiting.length;) {
    const batch = waiting.splice(0, alone ? 1 : waiting.length);
    if (alone) alone -= 1;
    try {
      const stored = await loadAgency({ fresh: true });
      let doc = stored.doc;
      // Each command sees the ones before it. A refused one changes nothing.
      const outcomes = batch.map((entry) => {
        try {
          const written = entry.apply(doc);
          doc = written.doc;
          return () => entry.resolve(written);
        } catch (error) {
          return () => entry.reject(error);
        }
      });
      const version = doc === stored.doc ? stored.version : await agencyStore().write(doc, stored.version);
      if (version !== null) {
        cache = { stored: { doc, version }, at: Date.now() };
        for (const settle of outcomes) settle();
        pause = 25;
        continue;
      }
      cache = undefined;
    } catch (error) {
      // The database refuses one of these changes. Each finds out for itself.
      if (batch.length > 1 && error instanceof AgencyError) {
        alone = batch.length;
        waiting.unshift(...batch);
      } else for (const { reject } of batch) reject(error);
      continue;
    }
    // Another process was first. Everyone decides again on what it stored.
    const now = Date.now();
    for (const { until, reject } of batch) {
      if (until <= now) reject(new ApiError(409, "conflict", "Someone else changed this at the same time. Try again."));
    }
    const again = batch.filter(({ until }) => until > now);
    if (alone) alone += again.length;
    waiting.unshift(...again);
    await wait(Math.random() * pause);
    pause = Math.min(pause * 2, 400);
  }
  writing = false;
}

/**
 * Applies a command and stores the result. A concurrent write makes the
 * compare-and-swap fail; the command then runs again on the fresh document,
 * so every rule is checked against what is actually stored.
 *
 * The whole agency is one document, so people working on unrelated websites
 * collide too. After a collision, the writes that wait in this process are
 * stored together, and a random pause keeps processes from colliding again.
 */
export async function mutateAgency<TInput, TResult>(
  command: Command<TInput, TResult>,
  actorId: string,
  input: TInput,
  patience = RETRY_MS
): Promise<{ doc: AgencyDocument; result: TResult }> {
  const until = Date.now() + patience;
  const apply = (doc: AgencyDocument) => applyCommand(doc, command, commandContext(actorId), input);
  if (!writing) {
    const stored = await loadAgency();
    const { doc, result } = apply(stored.doc);
    const version = await agencyStore().write(doc, stored.version);
    cache = version === null ? undefined : { stored: { doc, version }, at: Date.now() };
    if (version !== null) return { doc, result };
  }
  return new Promise((resolve, reject) => {
    waiting.push({ apply, until, reject, resolve: (written) => resolve(written as { doc: AgencyDocument; result: TResult }) });
    if (!writing) void writeWaiting();
  });
}

/**
 * Resolves `X-Workspace` (an immutable key, never an address) and `X-Site`
 * against the agency document. A miss re-reads once before failing, so a
 * workspace or site created on another instance a moment ago still opens.
 * An archived site is a miss, unless the caller asked to include those.
 */
export async function resolveAgencyScope(workspaceKey: string, siteSlug: string, fresh = false, includeArchived = false): Promise<Scope> {
  let { doc } = await loadAgency({ fresh });
  let { workspace, site, archived } = selectSite(doc, workspaceKey, siteSlug, includeArchived);
  if (!site && !fresh) {
    ({ doc } = await loadAgency({ fresh: true }));
    ({ workspace, site, archived } = selectSite(doc, workspaceKey, siteSlug, includeArchived));
  }
  if (!workspace) throw new ApiError(404, "workspace_not_found", "Workspace not found.");
  if (!site) throw new ApiError(404, "site_not_found", "Site not found in this workspace.");
  const project = projectForSite(workspace, site);
  if (!project) throw new ApiError(503, "site_project_unconfigured", "This site's project needs to be configured.");
  if (sharedCms()) {
    if (!process.env.AGENCY_SUPABASE_URL || !process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY) {
      throw new ApiError(503, "agency_unconfigured", "The shared database is unavailable.");
    }
  } else assertSiteConfigured(doc, workspace.key, site.slug);
  return {
    workspace: { key: workspace.key, slug: workspace.slug, name: workspace.name, members: [], sites: workspace.sites },
    project,
    site: { collections: site.collections, slug: site.slug, name: site.name, siteUrl: site.siteUrl, previewImageUrl: site.previewImageUrl, features: site.features, forms: site.forms, config: site.config, shop: site.shop, ...(archived && { archived }) },
    agency: doc
  };
}

function selectSite(doc: AgencyDocument, workspaceKey: string, siteSlug: string, includeArchived: boolean) {
  const workspace = doc.workspaces.find(({ key }) => key === workspaceKey);
  const site = workspace?.sites.find(({ slug }) => slug === siteSlug);
  if (site || !includeArchived) return { workspace, site };
  return { workspace, site: workspace?.archivedSites?.find((entry) => entry.site.slug === siteSlug)?.site, archived: true as const };
}

/** Each site needs its own database when hosted, and no two sites may share one. */
function assertSiteConfigured(doc: AgencyDocument, workspaceKey: string, siteSlug: string): void {
  const hosted = isHosted();
  let origin: string | undefined;
  try {
    origin = siteDatabaseOrigin(workspaceKey, siteSlug, hosted);
  } catch {
    throw new ApiError(503, "site_unconfigured", "This site's database isn't set up yet. Ask your agency to finish its setup.");
  }
  if (!origin) return;
  const serviceKey = process.env[`${environmentPrefix(workspaceKey, siteSlug)}SUPABASE_SERVICE_ROLE_KEY`]?.trim();
  for (const workspace of doc.workspaces) {
    for (const site of workspace.sites) {
      if (workspace.key === workspaceKey && site.slug === siteSlug) continue;
      let other: string | undefined;
      try {
        other = siteDatabaseOrigin(workspace.key, site.slug, hosted);
      } catch {
        continue;
      }
      const otherKey = process.env[`${environmentPrefix(workspace.key, site.slug)}SUPABASE_SERVICE_ROLE_KEY`]?.trim();
      if (other === origin || (hosted && serviceKey === otherKey)) {
        throw new ApiError(503, "workspaces_unconfigured", "Two sites share a database or service credential. Check the server's site configuration.");
      }
    }
  }
}

/** The signed-in person for agency routes, checked against the current document. */
export async function requireAgencyPerson(request: VercelRequest): Promise<{ doc: AgencyDocument; person: Person }> {
  const user = authenticate(request);
  if (user?.scope !== "cms") throw new ApiError(401, "unauthorized", "Sign in required.");
  const { doc } = await loadAgency({ fresh: true });
  const person = cmsPerson(doc, user);
  if (!person) throw new ApiError(401, "unauthorized", "Sign in again to continue.");
  return { doc, person };
}

/** Best effort: "last active" is approximate and must never fail a request. */
export async function touchPerson(doc: AgencyDocument, personId: string): Promise<void> {
  const person = findPerson(doc, personId);
  if (person?.lastActiveAt && Date.now() - Date.parse(person.lastActiveAt) < LAST_ACTIVE_GAP_MS) return;
  try {
    await mutateAgency(touchLastActive, personId, { minimumGapMs: LAST_ACTIVE_GAP_MS }, BEST_EFFORT_MS);
  } catch (error) {
    console.warn("[agency] couldn't record last active", error);
  }
}

/** Best effort: a publish notification must never fail the publish. */
export async function recordSitePublish(personId: string): Promise<void> {
  const workspace = currentWorkspace();
  if (!workspace) return;
  try {
    await mutateAgency(recordPublish, personId, { key: workspace.key, siteSlug: currentSite()?.slug ?? MAIN_SITE_SLUG }, BEST_EFFORT_MS);
  } catch (error) {
    console.warn("[agency] couldn't record the publish", error);
  }
}

// ---------------------------------------------------------------------------
// Invitation links

function invitationSignature(invitation: Pick<Invitation, "id" | "nonce">): string {
  return createHmac("sha256", getAuthSecret()).update(`invitation:${invitation.id}:${invitation.nonce}`).digest("base64url");
}

/** `<id>.<signature>`: the id finds the invitation, the signature proves the link is the current one. */
export function invitationToken(invitation: Pick<Invitation, "id" | "nonce">): string {
  return `${invitation.id}.${invitationSignature(invitation)}`;
}

export function findInvitationByToken(doc: AgencyDocument, token: unknown): Invitation | undefined {
  if (typeof token !== "string") return undefined;
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return undefined;
  const id = token.slice(0, separator);
  const invitation = doc.invitations.find((candidate) => candidate.id === id);
  if (!invitation) return undefined;
  const expected = Buffer.from(invitationSignature(invitation));
  const actual = Buffer.from(token.slice(separator + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? invitation : undefined;
}

/** The CMS origin for links in emails. Never taken from the request. */
export function cmsOrigin(): string {
  const configured = process.env.CMS_ORIGIN?.trim();
  if (!configured) {
    if (isHosted()) throw new ApiError(503, "invitations_unconfigured", "Set CMS_ORIGIN so invitation links point at the CMS.");
    return "http://localhost:5174";
  }
  const url = new URL(configured);
  if (url.protocol !== "https:" && (isHosted() || url.protocol !== "http:")) {
    throw new ApiError(503, "invitations_unconfigured", "CMS_ORIGIN must be an https:// origin.");
  }
  return url.origin;
}

/** The token travels in the fragment, so it never reaches a server log or a Referer header. */
export function invitationUrl(invitation: Pick<Invitation, "id" | "nonce">): string {
  return `${cmsOrigin()}/invitations#${invitationToken(invitation)}`;
}
