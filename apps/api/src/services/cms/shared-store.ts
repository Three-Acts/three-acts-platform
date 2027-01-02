import { approvedFile, fileAliases, queueReplacement } from "./media-replacements.js";
import { isDeepStrictEqual } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as wait } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { CmsError, columnForField, hasPublishWorkflow, isQueued, type CmsCollection, type CmsRecord, type ListRecordsOptions, type PublishStatus } from "../../domains/cms-schema/index.js";
import { ApiError } from "../http.js";
import { currentWorkspace, requestScope, sharedCms, type Scope } from "../workspaces.js";
import { RecordCollectionEngine, type StoredRecord } from "./collection-engine.js";
import { isShopCollection, siteCollectionRegistry } from "./site-registry.js";
import { shopError } from "../shop/shared-shop.js";
import type { RuleChange } from "./redirects.js";
import { statusWhileWaiting, undoPublished, type WaitingBuild, type WaitingPublication } from "../publishing/waiting.js";
import type { RecordVersion, VersionQuery } from "./versions.js";
import {
  keepPaused, markPublished, selectFileDeletions, type CmsDataStore, type FileDeletionQuery, type NewRecordRow,
  type HeldPublish, type PublicationQueues, type StoreListOptions, type QueuedFileDeletion, type UpdateRecordOptions
} from "./store.js";

export type SharedRecord = StoredRecord & { editHistory?: RecordVersion[] };

/** What publishing or staging also changes in the site's shop, in the same database transaction. */
type ShopRelease = { queues: PublicationQueues; liveRevision: string; selected: boolean; columns?: Record<string, Record<string, string>> };

/** `latest` is the newest version that went live. Staging versions don't count. */
export type PublishedVersion = {
  publishedAt: string;
  collections: unknown[];
  records: { collection: string; id: string; values: CmsRecord["values"] }[];
  latest: string | null;
};

/** What a commit publishes. `event` is what the version is called, when no person simply published it. */
type Release = { shop?: ShopRelease; event?: "automatic" };

/** Takes back the publish that waits for its build. */
const undo = Symbol("undo");

type Snapshot = {
  generation: number;
  revision: string;
  records: Record<string, SharedRecord[]>;
  deletions: QueuedFileDeletion[];
  /** Absent in a database without schema/shared/024_waiting_publications.sql. */
  publication?: WaitingPublication | null;
};

/** Settings saved by an API from before the languages migration still say whether tracking is paused. */
function readPaused(settings: CmsRecord[] = []) {
  for (const { values, liveValues } of settings) {
    keepPaused(values, values.analyticsPaused);
    if (liveValues) keepPaused(liveValues, liveValues.analyticsPaused);
  }
}

// History retention is independent of the size of the live catalogue.
function trimEditHistory(state: Snapshot) {
  let available = 2 * 1024 * 1024;
  const changes: { record: SharedRecord; version: RecordVersion }[] = [];
  for (const rows of Object.values(state.records)) {
    for (const record of rows) {
      const { editHistory } = record;
      if (editHistory) {
        for (const version of editHistory.slice(0, 20)) changes.push({ record, version });
        delete record.editHistory;
      }
    }
  }
  changes.sort((a, b) => b.version.createdAt.localeCompare(a.version.createdAt));
  for (const { record, version } of changes) {
    const size = Buffer.byteLength(JSON.stringify(version, null, 1)) + 64;
    if (size > available) continue;
    available -= size;
    (record.editHistory ??= []).push(version);
  }
}

export const stillPublishing = "The website is still building from the last publish. Wait for it to finish, then publish again.";
const changedDuringOperation = "The website changed during this operation. Refresh and try again.";

function conflict(): never {
  throw new CmsError("conflict", changedDuringOperation);
}

/**
 * The website moved on between this request's read and its commit, so nothing
 * was saved. It says nothing about the item being written: `siteWrite` runs the
 * operation again on the new content, which finds a real conflict if there is one.
 */
export class SiteCollision extends CmsError {
  constructor() {
    super("conflict", changedDuringOperation);
  }
}

/** What the database raises, before changing anything, when the website moved on. Other refusals stay conflicts. */
const collisions = new Set(["Site changed during review", "Site changed during staging", "Published content changed"]);

// Source gives up on a write after 20 seconds. A write answers within
// ANSWER_MS of starting: every database call gets no more than what is left,
// none is sent with too little to finish, and nothing is run again after
// RETRY_MS or without time for another attempt as long as the last one.
const ANSWER_MS = 17_000;
const RETRY_MS = 10_000;
const CALL_MS = 8_000;
const SHORTEST_CALL_MS = 2_000;
const WRITE_ATTEMPTS = 20;

function siteBusy(): never {
  throw new ApiError(503, "busy", "The site is busy. Try again.");
}

function changedElsewhere(): never {
  throw new CmsError("conflict", "This record was changed elsewhere. Reload and try again.");
}

/** A record without its history, which is trimmed on any record when the site runs out of room for it. */
function content(record: SharedRecord | undefined) {
  if (!record) return undefined;
  const { editHistory, ...rest } = record;
  void editHistory;
  return rest;
}

/** `collection` and `id` of the records a write changes or removes. */
type Touched = [collection: string, id: string][];

/** Whether any of these records differs from what `first` held: changed, removed or added since. */
function moved(first: Snapshot, now: Snapshot, records: Touched) {
  const row = (state: Snapshot, collection: string, id: string) => content(state.records[collection]?.find(item => item.id === id));
  return records.some(([collection, id]) => !isDeepStrictEqual(row(first, collection, id), row(now, collection, id)));
}

/** Per website in this process: the last write waiting to retry. */
const turns = new Map<string, Promise<void>>();

/** Retries in one process go one at a time, so they don't collide with each other. */
async function inTurn<T>(site: string, deadline: number, work: () => Promise<T>): Promise<T> {
  const previous = turns.get(site);
  let done!: () => void;
  const mine = new Promise<void>((resolve) => { done = resolve; });
  const tail = previous ? previous.then(() => mine) : mine;
  turns.set(site, tail);
  try {
    if (previous) {
      const timer = new AbortController();
      const free = await Promise.race([
        previous.then(() => true),
        wait(Math.max(0, deadline - Date.now()), false, { signal: timer.signal }).catch(() => false)
      ]);
      timer.abort();
      if (!free) siteBusy();
    }
    return await work();
  } finally {
    done();
    void tail.then(() => { if (turns.get(site) === tail) turns.delete(site); });
  }
}

/**
 * The write this code is running inside. `first` is the content its first
 * collided attempt was built on and `touched` what that write meant to change:
 * running it again must not replace what someone else did to those meanwhile.
 */
type Write = { commits: number; turn: boolean; end: number; first?: Snapshot; touched: Touched };
const writing = new AsyncLocalStorage<Write>();

/**
 * Runs a whole content operation, and runs it again from a new snapshot when
 * another write reached the website first. Every check in `operation` therefore
 * sees the content that is committed. It is not run again over a record that
 * someone else changed or removed: that is a conflict.
 *
 * The first attempt never waits, so a write that can't collide, like a
 * submission, never waits for one that can. Only attempts made again take turns.
 *
 * `operation` must make at most one commit, and keep uploads, rebuilds and other
 * outside effects out. Nothing is run again after a commit, or after a failure
 * that may have committed (a timeout or a lost response).
 */
export async function siteWrite<T>(operation: (attempt: number) => Promise<T>): Promise<T> {
  // Without a selected website there is no shared snapshot to collide on.
  if (!sharedCms() || !currentWorkspace()) return operation(0);
  const store = sharedStore();
  const outer = writing.getStore();
  // Part of a larger write that hasn't committed yet: that one is run again.
  if (outer && outer.commits === store.commits) return operation(0);
  const { workspace, site } = requestScope();
  const key = `${workspace.key}/${site.slug}`;
  const retryUntil = Date.now() + RETRY_MS;
  const write: Write = { commits: 0, turn: false, end: outer?.end ?? Date.now() + ANSWER_MS, touched: [] };
  for (let attempt = 0; ; attempt += 1) {
    const turn = attempt > 0 && !outer?.turn;
    write.commits = store.commits;
    write.turn = turn || Boolean(outer?.turn);
    let started = Date.now();
    const run = () => writing.run(write, async () => {
      started = Date.now();
      if (attempt) await store.assertUnmoved();
      return operation(attempt);
    });
    try {
      return await (turn ? inTurn(key, retryUntil, () => { store.discard(); return run(); }) : run());
    } catch (error) {
      if (!(error instanceof SiteCollision) || store.commits !== write.commits) throw error;
      const now = Date.now();
      if (attempt + 1 >= WRITE_ATTEMPTS || now >= retryUntil || now + (now - started) >= write.end) siteBusy();
      write.first ??= await store.current();
      store.discard();
      // Spreads out writers in other processes.
      await wait(Math.random() * Math.min(20 * 2 ** attempt, 400));
    }
  }
}

function unavailable(): never {
  throw new CmsError("unavailable", "The shared website database is unavailable.");
}

/** Separates the shop's tables from the content. A site without a shop has no release, and publishes as it always has. */
function shopRelease(queues: PublicationQueues, liveRevision: string | undefined, selected: boolean): { content: PublicationQueues; shop?: ShopRelease } {
  if (!requestScope().site.shop) return { content: queues };
  if (!liveRevision) throw new CmsError("unavailable", "Cannot verify the site's current publication.");
  const collections = new Map(siteCollectionRegistry().filter(isShopCollection).map((collection) => [collection.tableName, collection]));
  const inShop = Object.entries(queues).filter(([table, rows]) => collections.has(table) && (!selected || rows.length));
  return {
    content: Object.fromEntries(Object.entries(queues).filter(([table]) => !collections.has(table))),
    shop: {
      queues: Object.fromEntries(inShop), liveRevision, selected,
      // The database reads the values itself. Only the trusted field names are sent.
      columns: Object.fromEntries(inShop.map(([table]) => {
        const collection = collections.get(table)!;
        return [table, Object.fromEntries(collection.fields.map((field) => [field.key, columnForField(collection, field)]))];
      }))
    }
  };
}

const queueSize = (queues: PublicationQueues) => Object.values(queues).reduce((total, rows) => total + rows.length, 0);

// Never accept actor, site or workspace from a mutation body. Only
// requireAgencySiteAuth can attach a verified editor to this request.
async function rpc<T>(operation: string, input: object = {}, shop?: ShopRelease | typeof undo): Promise<T> {
  const { workspace, site, editor } = requestScope();
  const url = process.env.AGENCY_SUPABASE_URL;
  const key = process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) unavailable();
  const left = (writing.getStore()?.end ?? Infinity) - Date.now();
  if (left < SHORTEST_CALL_MS) siteBusy();
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const procedure = operation === "changes" ? "source_changes" : shop ? "source_shop_publish" : operation === "history" ? "source_history" :
    operation === "stage" || operation === "read_staging" ? "source_staging" : "source_cms";
  const caller = { ws: workspace.key, website: site.slug, actor_id: editor?.id ?? null, session_nonce: editor?.sessionVersion ?? null };
  const { data, error } = await db.rpc(procedure, operation === "changes" ? caller : {
    ...caller, operation: shop === undo ? "undo" : shop && operation === "commit" ? "publish" : operation,
    input: { ...input, ...(shop !== undo && shop), collections: site.collections ?? [] }
  }).abortSignal(AbortSignal.timeout(Math.min(CALL_MS, left)));
  if (error?.code === "PT404") throw new ApiError(404, "not_found", "Site or version unavailable.");
  if (error?.code === "PT409") {
    if (collisions.has(error.message)) throw new SiteCollision();
    conflict();
  }
  if (error?.code === "PT403") throw new ApiError(403, "forbidden", "Site access was revoked.");
  if (error?.code === "PT413") throw new ApiError(413, "site_full", "This database still has a site capacity limit. Ask the administrator to apply the shared database updates.");
  if (shop && error) throw shopError(error) === error ? new CmsError("unavailable", "Could not confirm publication. Refresh the queue and check the site database.") : shopError(error);
  if (error || data == null) unavailable();
  return data;
}

export function sharedHistory(input: { revision?: string; collectionId?: string; recordId?: string; limit: number; offset: number }) {
  return rpc<{ versions?: unknown[]; collections?: unknown[]; records?: { collection: string; id: string; values: CmsRecord["values"] }[] }>("history", input);
}

export async function sharedRevision() {
  const revision = await rpc<string>("revision");
  if (typeof revision !== "string" || !revision) unavailable();
  return revision;
}

/** Counts every save of the website's content, without reading any of it. */
export const sharedChanges = () => rpc<number>("changes");

// One coherent, bounded snapshot per request, including validation reads across
// collections. Only changed rows cross the wire on commit. A concurrent edit to
// any collection invalidates the snapshot, including its reference checks, and
// `siteWrite` runs the operation again on a new one.
class SharedStore implements CmsDataStore {
  readonly name = "shared";
  private snapshot?: Promise<Snapshot>;
  private pending: Promise<void> = Promise.resolve();
  /** How many times this request has saved. */
  commits = 0;

  constructor(private readonly scope: Scope, private readonly actor: string | undefined) {}

  private checkScope() {
    if (this.scope !== requestScope() || this.actor !== this.scope.editor?.id) unavailable();
  }

  private read() {
    this.checkScope();
    return this.snapshot ??= rpc<Snapshot>("read").then((snapshot) => {
      readPaused(snapshot.records["site-settings"]);
      return snapshot;
    });
  }

  /** Forgets the snapshot, so the next read sees the website as it is now. */
  discard() {
    this.snapshot = undefined;
  }

  /** The content this request is working from, if it has read any. */
  current() {
    return this.snapshot;
  }

  /** Before an attempt made again: what the write meant to change must be as it was. */
  async assertUnmoved() {
    const write = writing.getStore();
    if (write?.first && write.touched.length && moved(write.first, await this.read(), write.touched)) changedElsewhere();
  }

  async replacements(reviewed?: ReadonlySet<string>) {
    const snapshot = await this.read();
    return { revision: snapshot.revision, files: fileAliases(snapshot.records["media-library"] ?? [], reviewed) };
  }

  async stage(snapshot: { revision: string }, queues: PublicationQueues, liveRevision: string, selected: boolean) {
    const { generation } = await this.read();
    const saved = await rpc<string>("stage", { generation, snapshot }, shopRelease(queues, liveRevision, selected).shop);
    if (saved !== snapshot.revision) conflict();
  }

  async staging<T>() {
    return (await rpc<{ snapshot: T | null }>("read_staging")).snapshot;
  }

  private engine(state: Snapshot, collection: CmsCollection, history?: Map<string, RecordVersion[]>) {
    return new RecordCollectionEngine(collection, state.records[collection.id] ??= [], undefined, id => state.records[id], history);
  }

  private mutate<T>(change: (state: Snapshot) => T, release?: Release | typeof undo) {
    const run = this.pending.then(async () => {
      if (!this.actor) throw new ApiError(403, "forbidden", "Sign in to edit this website.");
      const before = await this.read();
      const after = structuredClone(before);
      const result = change(after);
      trimEditHistory(after);
      const remove: { collection: string; id: string }[] = [];
      const put: { collection: string; record: StoredRecord }[] = [];
      for (const [collection, rows] of Object.entries(after.records)) {
        const old = new Map((before.records[collection] ?? []).map(row => [row.id, row]));
        if (new Set(rows.map(row => row.id)).size !== rows.length) conflict();
        for (const record of rows) {
          if (!isDeepStrictEqual(old.get(record.id), record)) put.push({ collection, record });
          old.delete(record.id);
        }
        for (const id of old.keys()) remove.push({ collection, id });
      }
      const write = writing.getStore();
      if (write) {
        // Records that exist now and that this commit would really change or remove.
        const changing: Touched = [
          ...remove.map(({ collection, id }): Touched[number] => [collection, id]),
          ...put.flatMap(({ collection, record }): Touched => {
            const old = before.records[collection]?.find(row => row.id === record.id);
            return old && !isDeepStrictEqual(content(old), content(record as SharedRecord)) ? [[collection, record.id]] : [];
          })
        ];
        if (write.first && moved(write.first, before, changing)) changedElsewhere();
        else if (!write.first) write.touched = changing;
      }
      if (remove.length || put.length || !isDeepStrictEqual(before.deletions, after.deletions) ||
          !isDeepStrictEqual(before.publication, after.publication) || release) {
        const undoing = release === undo;
        const { shop, event } = undoing || !release ? {} : release;
        const saved = await rpc<Pick<Snapshot, "generation" | "revision" | "publication"> & { published?: number }>("commit", {
          generation: before.generation, put, remove, deletions: after.deletions, publish: Boolean(release) && !undoing, event,
          ...(undoing ? { undo: true } : after.publication !== undefined && { publication: after.publication })
        }, undoing && requestScope().site.shop ? undo : shop);
        if (saved.generation !== before.generation + 1 || !saved.revision) unavailable();
        this.commits += 1;
        this.snapshot = Promise.resolve({ ...after, generation: saved.generation, revision: saved.revision, publication: saved.publication });
        return { result, revision: saved.revision, shopItems: saved.published ?? 0 };
      }
      return { result, revision: before.revision, shopItems: 0 };
    });
    this.pending = run.then(() => undefined, () => undefined);
    return run;
  }

  private async edit<T>(collection: CmsCollection, change: (engine: RecordCollectionEngine) => T) {
    return (await this.mutate((state) => change(this.engine(state, collection)))).result;
  }

  async listRecords(c: CmsCollection, { waiting, ...options }: StoreListOptions) {
    const state = await this.read();
    if (!waiting?.size) return this.engine(state, c).list(options);
    const rows = (state.records[c.id] ?? []).map(row => ({ ...row, publishStatus: statusWhileWaiting(row.publishStatus, waiting.get(row.id)) }));
    return this.engine({ ...state, records: { ...state.records, [c.id]: rows } }, c).list(options);
  }
  async listLiveRecords(c: CmsCollection, options: ListRecordsOptions) {
    // The normal public SDK query has stable creation order. Keep other
    // sorts, searches and editorial reads on the collection engine.
    const { limit, offset = 0, sort } = options;
    if (!this.actor && !this.snapshot && hasPublishWorkflow(c) && !options.search &&
        limit && limit <= 500 && Number.isSafeInteger(offset) &&
        (!sort || (sort.key === "createdAt" && sort.direction === "desc"))) {
      this.checkScope();
      const result = await rpc<Snapshot | { page: CmsRecord[]; total: number }>("read", { pageCollection: c.id, limit, offset });
      if ("page" in result) {
        if (c.id === "site-settings") readPaused(result.page);
        return { records: result.page, total: result.total };
      }
      // A database still running 008 ignores the paging arguments.
      return this.engine(result, c).listLive(options);
    }
    return this.engine(await this.read(), c).listLive(options);
  }
  async countRecords(c: CmsCollection, filter?: { publishStatus?: PublishStatus; unread?: true }) {
    return this.engine(await this.read(), c).count(filter);
  }
  async getRecord(c: CmsCollection, id: string) {
    return this.engine(await this.read(), c).get(id);
  }
  async listVersions(c: CmsCollection, id: string, query: VersionQuery) {
    if (!this.actor) throw new ApiError(403, "forbidden", "Sign in to review changes.");
    if (!hasPublishWorkflow(c)) throw new CmsError("not_found", "Version history is unavailable for this collection.");
    const state = await this.read();
    const versions = state.records[c.id]?.find(row => row.id === id)?.editHistory ?? [];
    return this.engine(state, c, new Map([[id, versions]])).listVersions(id, query);
  }
  async getSubmissionBrief(c: CmsCollection, id: string) {
    return this.engine(await this.read(), c).getSubmissionBrief(id);
  }
  markSubmissionRead(c: CmsCollection, id: string) {
    return this.edit(c, engine => engine.markSubmissionRead(id));
  }
  insertRecords(c: CmsCollection, rows: NewRecordRow[]) {
    // A row that starts live changes what the website serves, so it needs its own revision and checkpoint.
    // Only a new website's first settings do. Nobody chose to publish them.
    const live = hasPublishWorkflow(c) && rows.some(row => row.publishStatus === "published");
    return this.mutate(state => this.engine(state, c).insert(rows), live ? { event: "automatic" } : undefined).then(({ result }) => result);
  }
  updateRecord(c: CmsCollection, record: CmsRecord, expected?: string, options?: UpdateRecordOptions) {
    return this.mutate(state => {
      const previous = state.records[c.id]?.find(row => row.id === record.id);
      const history = new Map([[record.id, previous?.editHistory ?? []]]);
      const engine = this.engine(state, c, history);
      const saved = engine.update(record, expected, options);
      if (!previous || !saved || saved === "conflict") return saved;
      const row = state.records[c.id].find(item => item.id === record.id)!;
      // Public redirect reads return the entire rule. Keep history only on
      // editorial rows, whose public and checkpoint projections use liveValues.
      if (hasPublishWorkflow(c)) row.editHistory = history.get(record.id);
      if (c.id === "media-library") queueReplacement(previous, row);
      return engine.get(row.id);
    }).then(({ result }) => result);
  }
  /** For collections without a publish workflow or history: nothing is journalled here. */
  updateRecords(c: CmsCollection, records: CmsRecord[]) {
    return this.edit(c, engine => {
      // Checked before any changes, so a refusal saves nothing.
      if (records.some(({ id, modifiedAt }) => engine.get(id)?.modifiedAt !== modifiedAt)) return "conflict";
      return records.map(record => engine.update(record, record.modifiedAt) as CmsRecord);
    });
  }
  deleteRecord(c: CmsCollection, id: string, expectedModifiedAt?: string) {
    return this.edit(c, engine => engine.delete(id, expectedModifiedAt));
  }
  setPublishStatus(c: CmsCollection, ids: string[], status: PublishStatus) {
    return this.edit(c, engine => engine.setPublishStatus(ids, status));
  }
  /** An unpublished item and where its visitors go change together, so one never waits without the other. */
  changeWithRules<T>(c: CmsCollection, rules: RuleChange, change: (engine: RecordCollectionEngine) => T) {
    const redirects = siteCollectionRegistry().find(({ id }) => id === "redirect-rules");
    return this.mutate(state => {
      const result = change(this.engine(state, c));
      if (redirects) {
        const engine = this.engine(state, redirects);
        for (const id of rules.remove) engine.delete(id);
        if (rules.insert.length) engine.insert(rules.insert.map(values => ({ publishStatus: "not_published", values })));
      }
      return result;
    }).then(({ result }) => result);
  }
  async publishQueued(): Promise<number> {
    throw new CmsError("validation", "Review the queue before publishing.");
  }
  publishReviewed(queues: PublicationQueues, liveRevision?: string, retired?: string[], held?: HeldPublish) {
    return this.publish(queues, liveRevision, false, retired, held);
  }
  publishSelected(_collections: CmsCollection[], queues: PublicationQueues, liveRevision?: string, retired?: string[], held?: HeldPublish) {
    return this.publish(queues, liveRevision, true, retired, held);
  }
  private async publish(queues: PublicationQueues, liveRevision: string | undefined, selected: boolean, retired: string[] = [], held?: HeldPublish) {
    const registry = siteCollectionRegistry();
    const { content, shop } = shopRelease(queues, liveRevision, selected);
    const expectedShopItems = shop ? queueSize(shop.queues) : 0;
    let waits = false as boolean;
    const { result, revision, shopItems } = await this.mutate(state => {
      if (liveRevision !== undefined && state.revision !== liveRevision) throw new SiteCollision();
      if (state.publication) throw new CmsError("conflict", stillPublishing);
      const waiting: WaitingPublication["records"] = [];
      let media: Set<string> | undefined;
      const engines = Object.entries(content).map(([table, expected]) => {
        const c = registry.find(item => item.tableName === table);
        if (!c || (!hasPublishWorkflow(c) && c.id !== "media-library")) conflict();
        const engine = this.engine(state, c);
        if (!selected) {
          const actual = new Set(state.records[c.id].filter(isQueued).map(row => row.id));
          if (actual.size !== expected.length || expected.some(({ id }) => !actual.has(id))) conflict();
        }
        if (held) {
          const ids = new Set(expected.map(row => row.id));
          for (const { id, publishStatus, liveValues } of state.records[c.id]) {
            if (ids.has(id)) waiting.push({ collection: c.id, id, before: { publishStatus, liveValues: liveValues ?? null } });
          }
        }
        if (c.id === "media-library" && expected.length) media = new Set(expected.map(row => row.id));
        return engine;
      });
      const { published } = RecordCollectionEngine.publishSelected(engines, content);
      if (selected && !published && !expectedShopItems) conflict();
      if (media) {
        for (const row of state.records["media-library"]) {
          if (media.has(row.id)) row.liveValues = approvedFile(row.values);
        }
      }
      const rules = state.records["redirect-rules"];
      if (rules && retired.length) state.records["redirect-rules"] = rules.filter(({ id }) => !retired.includes(id));
      if (held && state.publication !== undefined && published + expectedShopItems) {
        waits = true;
        state.publication = { ...held, actor: this.actor!, records: waiting, rules: (rules ?? []).filter(({ id }) => retired.includes(id)) };
      }
      return published;
    }, { shop });
    if (shopItems !== expectedShopItems) throw new CmsError("unavailable", "Could not confirm publication. Refresh the queue and check the site database.");
    return { published: result + shopItems, revision, ...(waits && { held: true }) };
  }
  /** The publish that waits for its website build, if there is one. */
  async waitingPublication() {
    return (await this.read()).publication ?? null;
  }
  /** What each item of a collection showed before the publish that waits. */
  async statusesBefore(c: CmsCollection, readShop: (ids: string[]) => Promise<CmsRecord[]>): Promise<Map<string, PublishStatus>> {
    const { publication, records } = await this.read();
    if (!publication) return new Map();
    const shop = isShopCollection(c);
    const before = new Map(shop
      ? (publication.shop ?? []).filter(({ table }) => table === c.tableName).map(({ id, status }) => [id, status])
      : publication.records.filter(({ collection }) => collection === c.id).map(({ id, before }) => [id, before.publishStatus]));
    if (!before.size) return before;
    // An item that someone edited since then shows its own status.
    const rows = shop ? await readShop([...before.keys()]) : records[c.id] ?? [];
    return new Map(rows.flatMap(({ id, publishStatus }) => {
      const status = before.get(id);
      return status && statusWhileWaiting(publishStatus, status) !== publishStatus ? [[id, status] as const] : [];
    }));
  }
  /** Changes the publish that waits, and answers whether it was still the same one. */
  private settle(startedAt: string, change: (state: Snapshot, publication: WaitingPublication) => void, release?: typeof undo) {
    return siteWrite(async () => {
      if ((await this.read()).publication?.startedAt !== startedAt) return false;
      await this.mutate(state => change(state, state.publication!), release);
      return true;
    });
  }
  /** Remembers which build the publish waits for. */
  waitForBuild(startedAt: string, build: WaitingBuild) {
    return this.settle(startedAt, (state, publication) => { state.publication = { ...publication, build }; });
  }
  /** The website shows the new content, so what it replaced can go. */
  confirmPublication(startedAt: string) {
    return this.settle(startedAt, state => { state.publication = null; });
  }
  /** The website still shows the old content. Everything goes back as it was before the publish. */
  undoPublication(startedAt: string) {
    return this.settle(startedAt, (state, { records, rules }) => {
      for (const { collection, id, before } of records) {
        const row = state.records[collection]?.find(item => item.id === id);
        if (row) undoPublished(row, before);
      }
      const current = state.records["redirect-rules"] ??= [];
      const ids = new Set(current.map(({ id }) => id));
      const addresses = new Set(current.map(({ values }) => values.sourcePath));
      current.push(...rules.filter(({ id, values }) => !ids.has(id) && !addresses.has(values.sourcePath)));
      state.publication = null;
    }, undo);
  }
  /**
   * One whole version, with the content it would replace. That content is read
   * first, so nothing can change unnoticed between this and `changeContent`.
   */
  async readVersion(revision: string) {
    const { records: current } = await this.read();
    const version = await rpc<PublishedVersion>("history", { revision, whole: true });
    // Without schema/shared/008_dashboard.sql this is only part of the version.
    if (version.latest === undefined) unavailable();
    return { ...version, current };
  }
  /** Changes several collections in one commit. Nothing goes live. */
  async changeContent<T>(change: (records: Snapshot["records"]) => T) {
    return (await this.mutate(state => change(state.records))).result;
  }
  // Changes to the deletion queue depend on nothing else that was read, so they
  // are safe to apply again after another write.
  private bookkeeping(change: (state: Snapshot) => void) {
    return siteWrite(async () => { await this.mutate(change); });
  }
  queueFileDeletions(urls: string[], requestedAt: string) {
    return this.bookkeeping(state => {
      const unique = new Set(urls);
      state.deletions = [...state.deletions.filter(item => !unique.has(item.url)), ...Array.from(unique, url => ({ url, requestedAt }))];
    });
  }
  markFileDeletionsPublished(at: string) {
    return this.bookkeeping(state => { state.deletions = markPublished(state.deletions, at); });
  }
  async listFileDeletions(query?: FileDeletionQuery) {
    return selectFileDeletions((await this.read()).deletions, query);
  }
  dropFileDeletions(entries: QueuedFileDeletion[]) {
    return this.bookkeeping(state => {
      const times = new Map(entries.map(entry => [entry.url, entry.requestedAt]));
      state.deletions = state.deletions.filter(entry => times.get(entry.url) !== entry.requestedAt);
    });
  }
}

const stores = new WeakMap<Scope, { actor?: string; store: SharedStore }>();

export function sharedStore() {
  const scope = requestScope();
  const actor = scope.editor?.id;
  const cached = stores.get(scope);
  if (cached && cached.actor === actor) return cached.store;
  const store = new SharedStore(scope, actor);
  stores.set(scope, { actor, store });
  return store;
}
