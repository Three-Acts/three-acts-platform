import { createContext } from "react";
import type { ReferenceUse } from "@three-acts/authoring/cms";
import { referenceLabelFor, subscribeReferenceLabels } from "../hooks/use-reference-labels";
import { subscribeReferenceUses } from "../lib/reference-uses";
import type { CmsBackend, CmsCollectionSummary, CmsRecord } from "../cms/types";
import { inLanguage, ownWords } from "../lib/languages";
import { createCollections, createCollectionsRefresher, type CollectionsActions } from "./collections";
import { createLanguages, type LanguagesActions } from "./languages";
import { createRecordList, createRecordListWriter, type RecordListActions } from "./record-list";
import { createArticlePages, type ArticlePage } from "./article-pages";
import { autosavesCollection, createRecordSession, type RecordSessionActions, type RecordSessionMeta } from "./record-session";
import { createStore, memoizeOne, type Store } from "./store";
import type { AutosaveSnapshot } from "./autosave-queue";
import type { CollectionGroup } from "../components/workspace/collection-sidebar";
import type { RecordFieldFilter, RecordSort, RecordStatusFilter } from "../lib/record-query";
import {
  createInitialState,
  createSelectors,
  differsFromLive,
  languageOf,
  selectDraftRecord,
  selectIsDirty,
  selectLastSavedRecord,
  type BulkIssue,
  type FieldError,
  type StatusIssue,
  type WorkspaceNotice,
  type WorkspaceSelectors,
  type WorkspaceState
} from "./state";

/** What collection-level UI reads (sidebar, tabs, top bar). */
export type CollectionsView = {
  items: CmsCollectionSummary[];
  activeId: string;
  active: CmsCollectionSummary | undefined;
  groups: CollectionGroup[];
  settingsCollections: CmsCollectionSummary[];
  queuedCount: number;
  isLoading: boolean;
};

/** What the record table, toolbar and list pane read. */
export type RecordListView = {
  articlePage?: ArticlePage;
  collection: CmsCollectionSummary | undefined;
  records: CmsRecord[];
  filteredRecords: CmsRecord[];
  selectedRecords: CmsRecord[];
  selectedIds: Set<string>;
  selectionMode: boolean;
  isLoading: boolean;
  loadError: string | null;
  search: string;
  status: RecordStatusFilter;
  sort: RecordSort;
  fieldFilter: RecordFieldFilter | null;
  isImportOpen: boolean;
  bulkIssue: BulkIssue | null;
};

/** What the record editor reads. `record` is null while the selected record loads. */
export type RecordSessionView = {
  collection: CmsCollectionSummary | undefined;
  selectedId: string | null;
  /** The open item, in `language`. */
  record: CmsRecord | null;
  lastSaved: CmsRecord | null;
  /** What it's shown and edited in. Empty for the original. */
  language: string;
  /** Only what the item says in `language`, to tell a translation from the original it falls back to. */
  own: CmsRecord | null;
  /** The whole item, in every language. */
  stored: CmsRecord | null;
  /** Made with New and not changed yet. Leaving it removes it. */
  isUntouchedNew: boolean;
  isDirty: boolean;
  isSaving: boolean;
  saveIssue: string | null;
  hasConflict: boolean;
  /** A refused status change (the content is saved). Never affects the save state. */
  statusIssue: StatusIssue | null;
  saveIssueKind: "invalid" | "failed" | "conflict" | "missing" | "session" | null;
  fieldErrors: readonly FieldError[];
  uploadingField: string | null;
  loadError: string | null;
  isGone: boolean;
  /** Records pointing at this record's saved values (null while unknown). See `RecordSessionState`. */
  referenceUses: ReferenceUse[] | null;
  autosave: AutosaveSnapshot;
  /** Editable record in a publish-workflow collection: saves happen on their own. */
  autosaves: boolean;
  /** The working values differ from the live snapshot the site renders. */
  differsFromLive: boolean;
};

/**
 * The workspace's swappable implementation behind a stable
 * `{ state, actions, meta }` interface. `state` is read through the selector
 * hooks in ./hooks; `actions` are stable functions that always act on the
 * current state; `meta` exposes the session's async-integrity checks.
 */
export type WorkspaceController = {
  store: Store<WorkspaceState>;
  views: {
    collections: (state: WorkspaceState) => CollectionsView;
    list: (state: WorkspaceState) => RecordListView;
    session: (state: WorkspaceState) => RecordSessionView;
  };
  actions: {
    collections: CollectionsActions;
    list: RecordListActions;
    session: RecordSessionActions;
    languages: LanguagesActions;
    clearError: () => void;
    clearNotice: () => void;
  };
  meta: { session: RecordSessionMeta; selectors: WorkspaceSelectors };
  /** Starts background subscriptions (selection pruning); returns the stop function. */
  connect: () => () => void;
};

export const WorkspaceContext = createContext<WorkspaceController | null>(null);

export function createWorkspaceController(backend: Pick<CmsBackend, "data" | "storage">, workspaceSlug?: string, options?: { pagedArticles?: boolean }): WorkspaceController {
  const store = createStore(createInitialState());
  // Search matches references by the names the table shows (cached labels for this backend).
  const selectors = createSelectors((field, value) =>
    "reference" in field && field.reference ? referenceLabelFor(backend as CmsBackend, field.reference.collectionId, field.reference.valueField, value) : null
  );
  const setError = (message: string | null) => store.set((state) => (state.error === message ? state : { ...state, error: message }));
  const setNotice = (message: WorkspaceNotice | null) => store.set((state) => (state.notice === message ? state : { ...state, notice: message }));
  const refreshCollections = createCollectionsRefresher(store, backend.data, setError);
  const languages = createLanguages(store, backend.data, workspaceSlug);
  const deps = { store, data: backend.data, storage: backend.storage, selectors, setError, setNotice, refreshCollections, selectLanguage: languages.select };

  const pages = options?.pagedArticles ? createArticlePages(deps) : undefined;
  const writer = createRecordListWriter(deps, pages);
  const session = createRecordSession(deps, writer, workspaceSlug);
  const list = createRecordList(deps, session, writer, pages);
  const collections = createCollections({ store, data: backend.data, setError, refresh: refreshCollections }, session);

  // Hidden selections (records ticked, then filtered out by a search) must not
  // silently accumulate: prune whenever the visible list changes.
  function connect() {
    const stopLabels = subscribeReferenceLabels(() => store.set((state) => ({ ...state, list: { ...state.list, labelsVersion: state.list.labelsVersion + 1 } })));
    let lastVisible = selectors.filteredRecords(store.get());
    const stopPruning = store.subscribe(() => {
      const state = store.get();
      const visible = selectors.filteredRecords(state);
      if (visible === lastVisible) return;
      lastVisible = visible;
      if (state.list.articlePage || state.list.selectedIds.size === 0) return;
      const visibleIds = new Set(visible.map((record) => record.id));
      const next = new Set([...state.list.selectedIds].filter((id) => visibleIds.has(id)));
      if (next.size !== state.list.selectedIds.size) store.set((current) => ({ ...current, list: { ...current.list, selectedIds: next, bulkIssue: null } }));
    });
    // Who points at the open record: re-read when its saved copy changes or an index settles.
    let savedSeen = store.get().session.lastSaved;
    const stopSaved = store.subscribe(() => {
      const saved = store.get().session.lastSaved;
      if (saved === savedSeen) return;
      savedSeen = saved;
      session.actions.syncReferenceUses();
    });
    const stopUses = subscribeReferenceUses(() => session.actions.syncReferenceUses());
    // A New record a reload or closed tab left untouched in this browser is removed.
    void session.actions.discardAbandonedNew();
    return () => {
      stopLabels();
      stopPruning();
      stopSaved();
      stopUses();
    };
  }

  const collectionsView = memoizeOne(
    (items: CmsCollectionSummary[], activeId: string, isLoading: boolean): CollectionsView => ({
      items,
      activeId,
      active: selectors.of.activeCollection(items, activeId),
      groups: selectors.of.groups(items),
      settingsCollections: selectors.of.settingsCollections(items),
      // Drives the top bar's "Publish site" count across the whole registry.
      queuedCount: items.reduce((sum, collection) => sum + collection.queuedCount, 0),
      isLoading
    })
  );

  const listView = memoizeOne(
    (listState: WorkspaceState["list"], collection: CmsCollectionSummary | undefined, filteredRecords: CmsRecord[], selectedRecords: CmsRecord[]): RecordListView => ({
      collection,
      records: listState.records,
      articlePage: listState.articlePage,
      filteredRecords,
      selectedRecords,
      selectedIds: listState.selectedIds,
      selectionMode: listState.selectionMode,
      isLoading: listState.isLoading,
      loadError: listState.loadError,
      search: listState.search,
      status: listState.status,
      sort: listState.sort,
      fieldFilter: listState.fieldFilter,
      isImportOpen: listState.isImportOpen,
      bulkIssue: listState.bulkIssue
    })
  );

  const sessionView = memoizeOne(
    (sessionState: WorkspaceState["session"], collection: CmsCollectionSummary | undefined, record: CmsRecord | null, lastSaved: CmsRecord | null, isDirty: boolean, language: string): RecordSessionView => ({
      collection,
      selectedId: sessionState.selectedId,
      record: inLanguage(record, language),
      lastSaved: inLanguage(lastSaved, language),
      language,
      own: ownWords(record, language),
      stored: record,
      isUntouchedNew: sessionState.isUntouchedNew,
      isDirty,
      isSaving: sessionState.isSaving,
      saveIssue: sessionState.saveIssue,
      hasConflict: sessionState.hasConflict,
      statusIssue: sessionState.statusIssue,
      saveIssueKind: sessionState.saveIssueKind,
      fieldErrors: sessionState.fieldErrors,
      loadError: sessionState.loadError,
      isGone: sessionState.isGone,
      referenceUses: sessionState.referenceUses,
      uploadingField: sessionState.uploadingField,
      autosave: sessionState.autosave,
      autosaves: autosavesCollection(collection),
      differsFromLive: record ? differsFromLive(record, collection?.fields ?? []) : false
    })
  );

  return {
    store,
    views: {
      collections: (state) => collectionsView(state.collections.items, state.collections.activeId, state.collections.isLoading),
      list: (state) => listView(state.list, selectors.activeCollection(state), selectors.filteredRecords(state), selectors.selectedRecords(state)),
      session: (state) => sessionView(state.session, selectors.activeCollection(state), selectDraftRecord(state), selectLastSavedRecord(state), selectIsDirty(state), languageOf(state, selectors.activeCollection(state)))
    },
    actions: { collections, languages, list, session: session.actions, clearError: () => setError(null), clearNotice: () => setNotice(null) },
    meta: { session: session.meta, selectors },
    connect
  };
}
