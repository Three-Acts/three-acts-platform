import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "@three-acts/sdk";
import { createRestCmsBackend } from "../src/cms/rest-backend";
import { CmsError, collectionRegistry, type CmsCollectionSummary, type CmsDataAdapter, type CmsRecord, type CmsStorageAdapter } from "../src/cms/types";
import { canExportRecords, consentText, countByForm, formFilter, listedForms } from "../src/components/forms/submissions";
import { createWorkspaceController } from "../src/workspace/controller";
import { lockInbox } from "../src/workspace/collections";
import { setEditorLocked } from "../src/auth/editor-lock";
import { defaultRecordQuery, queryRecords } from "../src/lib/record-query";
import { recordsToCsv } from "../src/lib/export-records";
import { submissionBackup } from "../src/lib/submission-backup";

const inbox: CmsCollectionSummary = { ...collectionRegistry.find(({ id }) => id === "form-submissions")!, count: 1, queuedCount: 0, submissionAccess: "manage" };
const article: CmsCollectionSummary = { ...collectionRegistry.find(({ id }) => id === "articles")!, count: 0, queuedCount: 0 };
const row: CmsRecord = {
  id: "request", publishStatus: "not_published", createdAt: "2026-12-03", modifiedAt: "2026-12-03",
  values: { form: "contact", email: "lee@studio.test", submittedBy: "Lee", consent: true }
};

test("ambiguous flags remain unconfirmed on screen, in spreadsheet exports and in backups", () => {
  assert.equal(consentText(true), "Unconfirmed");
  assert.equal(consentText(false), "Unconfirmed");
  assert.equal(consentText("no"), "No");
  assert.equal(consentText("yes"), "Yes");
  const rows = [row, { ...row, values: { ...row.values, formRevision: "contact-v1", replyConsent: "no", consent: null } }];
  const csv = recordsToCsv(inbox, rows);
  assert.match(csv, /legacyConsent,formRevision,replyConsent,marketingConsent/);
  assert.match(csv, /unconfirmed,unconfirmed/);
  assert.match(csv, /contact-v1,no,unconfirmed/);
  assert.match(submissionBackup(inbox, rows), /unconfirmed/);
  assert.equal(canExportRecords(inbox), true);
  assert.equal(canExportRecords({ ...inbox, submissionAccess: "read" }), false);
  assert.equal(canExportRecords({ ...inbox, submissionAccess: undefined }), false);
});

const suspect: CmsRecord = { ...row, id: "suspect", values: { ...row.values, spam: "yes" } };

test("spam has a list of its own and stays out of its form's", () => {
  const all = [row, suspect];
  const counts = countByForm(all);
  assert.deepEqual([counts.get("contact"), counts.get("spam")], [1, 1]);
  assert.equal(listedForms(inbox, counts).at(-1)?.label, "Spam");
  assert.ok(!listedForms(inbox, countByForm([row])).some(({ value }) => value === "spam"), "without any there is no list");
  const listed = (form: string) => queryRecords(inbox, all, { ...defaultRecordQuery, field: formFilter(form) }).map(({ id }) => id);
  assert.deepEqual([listed("contact"), listed("spam")], [["request"], ["suspect"]]);
  const spamField = { key: "spam", label: "Spam", type: "readonly" as const };
  assert.match(submissionBackup({ ...inbox, fields: [...inbox.fields, spamField] }, [suspect]), /spam[\s\S]*v:""yes""/);
});

test("\"Not spam\" moves the open message to its form, and a failure leaves it", async () => {
  let fails = true;
  const data = {
    async listCollections() { return [inbox]; },
    async markSubmissionNotSpam() {
      if (fails) throw new CmsError("unavailable", "Offline");
      return { ...suspect, values: { ...suspect.values, spam: "" } };
    }
  } as Partial<CmsDataAdapter> as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [inbox], isLoading: false },
    list: { ...state.list, records: [suspect] },
    session: { ...state.session, selectedId: suspect.id, draft: suspect, lastSaved: suspect }
  }));
  await assert.rejects(actions.list.markSubmissionNotSpam(suspect.id), /Offline/);
  assert.equal(store.get().list.records[0].values.spam, "yes");
  fails = false;
  await actions.list.markSubmissionNotSpam(suspect.id);
  assert.equal(store.get().list.records[0].values.spam, "");
  assert.equal(store.get().session.draft?.values.spam, "");
});

test("staff mark spam one by one or together, and what fails stays selected", async () => {
  const [first, second] = ["a", "b"].map((id) => ({ ...suspect, id, values: { ...suspect.values, spam: "" } }));
  const asked: string[] = [];
  const data = {
    async listCollections() { return [inbox]; },
    async listRecords() { return { records: [first, second], total: 2 }; },
    async markSubmissionSpam(id) {
      asked.push(id);
      if (id === "b") throw new CmsError("unavailable", "Offline");
      return { ...first, values: { ...first.values, spam: "yes", unread: "" } };
    }
  } as Partial<CmsDataAdapter> as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  const reset = () => store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [inbox], isLoading: false },
    list: { ...state.list, records: [first, second], selectedIds: new Set(["a", "b"]) }
  }));
  reset();
  store.set((state) => ({ ...state, session: { ...state.session, selectedId: "a", draft: first, lastSaved: first } }));
  await actions.list.markSubmissionSpam("a");
  assert.equal(store.get().list.records.find(({ id }) => id === "a")?.values.spam, "yes");
  reset();
  await actions.list.markSelectedSpam();
  assert.deepEqual(asked, ["a", "a", "b"]);
  assert.deepEqual([...store.get().list.selectedIds], ["b"]);
});

test("the REST backend asks the API to mark spam and to take it back", async () => {
  const sent: unknown[] = [];
  const { apiFetch } = createApiClient({ fetch: async (url, init) => { sent.push([String(url), init?.method, JSON.parse(String(init?.body))]); return Response.json({ ok: true, data: suspect }); } });
  const { data } = createRestCmsBackend({ apiFetch });
  await data.markSubmissionSpam!("a/b");
  await data.markSubmissionNotSpam!("a/b");
  const address = "/api/cms/collections/form-submissions/records/a%2Fb";
  assert.deepEqual(sent, [[address, "POST", { action: "spam" }], [address, "POST", { action: "not-spam" }]]);
});

test("a stale export uses the server gate and a revoked role clears the pane and selection", async () => {
  const requests: string[] = [];
  const data = {
    async listCollections() { return [article]; },
    async listRecords(id, options) {
      requests.push(id + "/" + options?.purpose);
      throw new CmsError("forbidden", "Access changed");
    }
  } as Partial<CmsDataAdapter> as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [article, inbox], isLoading: false },
    list: { ...state.list, records: [row], selectionMode: true, selectedIds: new Set([row.id]) },
    session: { ...state.session, selectedId: row.id, draft: row, lastSaved: row }
  }));
  actions.list.exportRecords([row], "backup");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(requests, ["form-submissions/export"]);
  assert.equal(store.get().collections.activeId, "articles");
  assert.equal(store.get().session.draft, null);
  assert.equal(store.get().session.lastSaved, null);
  assert.deepEqual(store.get().list.records, []);
  assert.equal(store.get().list.selectedIds.size, 0);
  assert.deepEqual(store.get().notice, { inboxAccessChanged: true });
  assert.equal(store.get().error, null);
});

test("locking clears the inbox and stale grants cannot return after a session renewal", async () => {
  let release!: (items: CmsCollectionSummary[]) => void;
  const pending = new Promise<CmsCollectionSummary[]>((resolve) => { release = resolve; });
  const data = { listCollections: () => pending } as Partial<CmsDataAdapter> as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [article, inbox], isLoading: false },
    list: { ...state.list, records: [row], search: "lee", isImportOpen: true },
    session: { ...state.session, selectedId: row.id, draft: row, lastSaved: row }
  }));
  const beforeLock = actions.collections.refresh();
  setEditorLocked(true);
  try {
    store.set(lockInbox);
    assert.deepEqual(store.get().collections.items, []);
    assert.equal(store.get().session.selectedId, null);
    assert.equal(store.get().session.draft, null);
    assert.equal(store.get().session.lastSaved, null);
    assert.deepEqual(store.get().list.records, []);
    assert.equal(store.get().list.search, "");
    assert.equal(store.get().list.isImportOpen, false);
  } finally {
    setEditorLocked(false);
  }
  release([article, inbox]);
  await beforeLock;
  assert.deepEqual(store.get().collections.items, []);
  await actions.collections.refresh();
  assert.equal(store.get().collections.activeId, article.id);
  assert.deepEqual(store.get().collections.items, [article, inbox]);
  assert.equal(store.get().session.draft, null);
});

test("locking removes the inbox badge without disturbing an unsaved article", () => {
  const { store } = createWorkspaceController({ data: {} as Partial<CmsDataAdapter> as CmsDataAdapter, storage: {} as CmsStorageAdapter });
  const draft = { ...row, values: { title: "Still editing" } };
  store.set((state) => ({
    ...state,
    collections: { activeId: article.id, items: [article, { ...inbox, unreadSubmissions: 3 }], isLoading: false },
    list: { ...state.list, search: "title" },
    session: { ...state.session, selectedId: draft.id, draft, lastSaved: { ...draft, values: { title: "Earlier" } } }
  }));
  const { session, list } = store.get();
  store.set(lockInbox);
  assert.deepEqual(store.get().collections.items, [article]);
  assert.equal(store.get().session, session);
  assert.equal(store.get().list, list);
});

test("a refused inbox read clears answers immediately even if registry refresh is unavailable", async () => {
  const data = {
    async listRecords() { throw new CmsError("forbidden", "Access changed"); },
    async listCollections() { throw new Error("Offline"); }
  } as unknown as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [article, inbox], isLoading: false },
    list: { ...state.list, records: [row] },
    session: { ...state.session, selectedId: row.id, draft: row, lastSaved: row }
  }));
  await actions.list.refresh();
  assert.deepEqual(store.get().collections.items, [article]);
  assert.equal(store.get().session.selectedId, null);
  assert.equal(store.get().session.draft, null);
  assert.deepEqual(store.get().list.records, []);
  assert.deepEqual(store.get().notice, { inboxAccessChanged: true });
  assert.equal(store.get().error, null);
});

test("a refused export preserves an inbox that still permits replies", async () => {
  const data = {
    async listRecords() { throw new CmsError("forbidden", "Access changed"); },
    async listCollections() { return [article, { ...inbox, submissionAccess: "read" }]; }
  } as unknown as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [article, inbox], isLoading: false },
    list: { ...state.list, records: [row], selectionMode: true, selectedIds: new Set([row.id]) },
    session: { ...state.session, selectedId: row.id, draft: row, lastSaved: row }
  }));
  actions.list.exportRecords([row], "backup");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(store.get().collections.activeId, inbox.id);
  assert.equal(store.get().collections.items.at(-1)?.submissionAccess, "read");
  assert.equal(store.get().list.selectionMode, false);
  assert.equal(store.get().session.draft, row);
  assert.match(store.get().error ?? "", /Only a site administrator can export/);
});

test("a restored session keeps the inbox closed through a failed check and a retry", async () => {
  let offline = true;
  const data = {
    async listCollections() {
      if (offline) throw new Error("Offline");
      return [article];
    }
  } as Partial<CmsDataAdapter> as CmsDataAdapter;
  const { store, actions } = createWorkspaceController({ data, storage: {} as CmsStorageAdapter });
  store.set((state) => ({
    ...state,
    collections: { activeId: inbox.id, items: [article, inbox], isLoading: false },
    list: { ...state.list, records: [row] },
    session: { ...state.session, selectedId: row.id, draft: row, lastSaved: row }
  }));
  store.set(lockInbox);
  assert.equal(store.get().collections.inboxSuspended, "checking");
  await actions.collections.refresh();
  assert.equal(store.get().collections.inboxSuspended, "failed");
  assert.equal(store.get().error, null);
  assert.equal(store.get().session.draft, null);
  assert.deepEqual(store.get().list.records, []);
  offline = false;
  const retry = actions.collections.refresh();
  assert.equal(store.get().collections.inboxSuspended, "checking");
  await retry;
  assert.equal(store.get().collections.inboxSuspended, undefined);
  assert.deepEqual(store.get().collections.items, [article]);
  assert.deepEqual(store.get().notice, { inboxAccessChanged: true });
});
