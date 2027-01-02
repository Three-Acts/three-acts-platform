import { useEffect, useMemo, useRef, useState } from "react";
import { useCmsBackend } from "../../../cms/backend-context";
import type { CmsCollectionSummary, CmsRecord, CmsRecordValue, ImportUpdateResult, PageRouteManifest } from "../../../cms/types";
import { useLiveChanges } from "../../../hooks/use-live-changes";
import { useSettingsRecord } from "../../../hooks/use-settings-record";
import { inLanguage } from "../../../lib/languages";
import { readSiteDefaults, text } from "./seo";
import type { SiteDefaults } from "./seo";

/** Static pages sort by path, so "/" leads and nested paths sit under their parent. */
function sortPages(records: CmsRecord[]): CmsRecord[] {
  return [...records].sort((a, b) => text(a.values, "pagePath").localeCompare(text(b.values, "pagePath")));
}

type UsePageSettingsOptions = {
  initialRecordId?: string;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
};

/**
 * Data logic for the Page settings view: the page list and selection, plus
 * the read-only site defaults the form's fallbacks and previews render from.
 * Editing the selected page (draft, dirty tracking, saves, conflicts,
 * uploads) is the shared `useSettingsRecord`.
 */
export function usePageSettings(collection: CmsCollectionSummary, { initialRecordId, onDirtyChange, onSaved }: UsePageSettingsOptions) {
  const { data } = useCmsBackend();
  const record = useSettingsRecord({ collection, onDirtyChange, onSaved });
  const { isDirty, isSaving, lastSaved, load, receive, reportError } = record;
  const [loadedPages, setPages] = useState<CmsRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pagesFailed, setPagesFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [manifest, setManifest] = useState<PageRouteManifest | null>(null);
  const [routeStatus, setRouteStatus] = useState<"checking" | "ready" | "failed" | "unconfigured">("checking");
  const [refresh, setRefresh] = useState(0);
  /** The route list whose new pages are in `pages`. Reading the routes gives new pages their settings. */
  const [syncedManifest, setSyncedManifest] = useState<PageRouteManifest | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(false);
  const createRequest = useRef<symbol | null>(null);
  const [siteRecord, setSiteRecord] = useState<CmsRecord | null>(null);
  const [hasSiteSettings, setHasSiteSettings] = useState(false);

  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  });

  useEffect(() => {
    let isMounted = true;

    data
      .listRecords(collection.id)
      .then(({ records }) => {
        if (!isMounted) {
          return;
        }

        const sorted = sortPages(records);
        setPagesFailed(false);
        setPages(sorted);
        const selected = initialRecordId ? sorted.find(({ id }) => id === initialRecordId) : sorted[0];
        load(selected ?? null);
        if (initialRecordId && !selected) reportError(new Error("It may have been deleted."), "This page is no longer available");
      })
      .catch(() => {
        if (isMounted) {
          setPagesFailed(true);
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
      createRequest.current = null;
    };
  }, [collection.id, data, initialRecordId, load, reload, reportError]);

  // A slow deployment must never delay existing records or replace an open draft.
  useEffect(() => {
    let active = true;
    data.listRecords(collection.id, { pageRoutes: true, limit: 1 })
      .then(({ pageRoutes }) => {
        if (!active) return;
        setManifest(pageRoutes ?? null);
        setRouteStatus(pageRoutes ? "ready" : "unconfigured");
      })
      .catch(() => {
        if (active) setRouteStatus("failed");
      });
    return () => { active = false; };
  }, [collection.id, data, refresh]);

  function refreshRoutes() {
    setAddError(false);
    setRouteStatus("checking");
    setRefresh((counter) => counter + 1);
  }

  function retryPages() {
    setIsLoading(true);
    setPagesFailed(false);
    setReload((counter) => counter + 1);
  }

  // The list shows the selected page as last saved, so saves and reloads
  // (status pill, name, path) appear without refetching.
  const pages = useMemo(
    () => sortPages(loadedPages.map((page) => (lastSaved && page.id === lastSaved.id ? lastSaved : page))),
    [lastSaved, loadedPages]
  );

  const shown = useRef({ pages, isDirty });
  useEffect(() => {
    shown.current = { pages, isDirty };
  });
  useLiveChanges(collection.id, async () => {
    if (isLoading || pagesFailed || isSaving || adding) return false;
    const { records } = await data.listRecords(collection.id);
    // Something was saved, added or opened here meanwhile.
    if (shown.current.pages !== pages) return false;
    const openId = lastSaved?.id;
    const open = records.find(({ id }) => id === openId);
    if (open && !receive(open)) return false;
    setPages(records);
    // The open page was deleted. Edits to it stay, and saving them says so.
    if (openId && !open && !shown.current.isDirty) load(sortPages(records)[0] ?? null);
    onSavedRef.current();
    return true;
  });

  // Site settings are read-only here: they only feed the title template,
  // default description/image placeholders and the previews. A registry
  // without a site-settings singleton is fine — everything falls back to empty.
  useEffect(() => {
    let isMounted = true;

    data
      .listCollections()
      .then(async (collections) => {
        const site = collections.find((candidate) => candidate.settingsView === "site");
        if (!site) {
          return;
        }

        const { records } = await data.listRecords(site.id, { limit: 1 });
        if (isMounted) {
          setHasSiteSettings(true);
          setSiteRecord(records[0] ?? null);
        }
      })
      .catch(() => {
        // Previews degrade to the page's own values; not worth a toast.
      });

    return () => {
      isMounted = false;
    };
  }, [data]);

  const site: SiteDefaults = useMemo(() => {
    const defaults = readSiteDefaults(inLanguage(siteRecord, record.language));
    return manifest ? { ...defaults, titleTemplate: manifest.titleTemplate, canonicalOrigin: manifest.canonicalOrigin } : defaults;
  }, [siteRecord, manifest, record.language]);

  const unlisted = useMemo(() => {
    if (isLoading || pagesFailed) return [];
    const saved = new Set(pages.map((page) => text(page.values, "pagePath")));
    return manifest?.routes.filter(({ path }) => !saved.has(path)) ?? [];
  }, [isLoading, manifest, pages, pagesFailed]);
  const syncing = unlisted.length > 0 && syncedManifest !== manifest;
  /** Pages the API couldn't add settings for. They can still be added by hand. */
  const missing = syncing ? [] : unlisted;

  // Only adds rows, so an open draft and its unsaved changes stay as they are.
  const hasSelection = useRef(false);
  useEffect(() => {
    hasSelection.current = Boolean(record.draft || selectedPath);
  });
  useEffect(() => {
    if (!syncing) return;
    let active = true;
    data.listRecords(collection.id)
      .then(({ records }) => {
        if (!active) return;
        setPages((current) => {
          const known = new Set(current.map(({ id }) => id));
          return [...current, ...records.filter(({ id }) => !known.has(id))];
        });
        if (!hasSelection.current && !initialRecordId) load(sortPages(records)[0] ?? null);
        onSavedRef.current();
      })
      .catch(() => {
        // The pages are then listed as missing, and Refresh routes tries again.
      })
      .finally(() => {
        if (active) setSyncedManifest(manifest);
      });
    return () => { active = false; };
  }, [collection.id, data, initialRecordId, load, manifest, syncing]);
  const selectedRoute = missing.find(({ path }) => path === selectedPath);

  function selectPage(pageId: string | null, path: string | null = null) {
    // Commit the outgoing page's saved copy before `lastSaved` moves on.
    setPages(pages);
    setSelectedPath(path);
    setAddError(false);
    load(pageId ? (pages.find((page) => page.id === pageId) ?? null) : null);
  }

  async function createPage() {
    if (!selectedRoute || addError || routeStatus !== "ready" || createRequest.current) return;
    const request = Symbol();
    createRequest.current = request;
    setAdding(true);
    setAddError(false);
    const pagePath = selectedRoute.path;
    try {
      const created = await data.createRecord(collection.id, { pageName: selectedRoute.title, pagePath }).catch(async () => {
        // Another editor may have added it, or our response may have been lost.
        const { records } = await data.listRecords(collection.id);
        return records.find((row) => row.values.pagePath === pagePath);
      });
      if (createRequest.current !== request) return;
      if (!created) {
        setAddError(true);
        return;
      }
      setPages([...pages, created]);
      setSelectedPath(null);
      load(created);
      onSavedRef.current();
      return created.id;
    } catch {
      if (createRequest.current === request) setAddError(true);
    } finally {
      if (createRequest.current === request) {
        setAdding(false);
        createRequest.current = null;
      }
    }
  }

  async function deletePage() {
    const deletedId = record.draft?.id;
    if (!deletedId) {
      return;
    }

    try {
      await data.deleteRecord(collection.id, deletedId);
      const index = pages.findIndex((page) => page.id === deletedId);
      const remaining = pages.filter((page) => page.id !== deletedId);
      setPages(remaining);
      load(remaining[Math.min(Math.max(index, 0), remaining.length - 1)] ?? null);
      onSavedRef.current();
    } catch (error) {
      reportError(error, "Couldn’t delete this page");
    }
  }

  /**
   * Updates the pages a CSV's rows match by URL (see ImportUpdateResult) and
   * shows the result: the list and the open page take the new values.
   */
  async function importPages(rows: Array<Record<string, CmsRecordValue>>): Promise<ImportUpdateResult> {
    const openId = record.draft?.id;
    let result: ImportUpdateResult;
    try {
      result = await data.importUpdates(collection.id, "pagePath", rows);
    } catch (error) {
      // Pages save one by one, so some may have changed before the failure: show what's stored now.
      try {
        const next = sortPages((await data.listRecords(collection.id)).records);
        setPages(next);
        load(next.find((page) => page.id === openId) ?? next[0] ?? null);
        onSavedRef.current();
      } catch {
        // The list catches up on its next load.
      }
      throw error;
    }
    const updated = new Map(result.records.map((page) => [page.id, page]));
    const next = pages.map((page) => updated.get(page.id) ?? page);
    setPages(next);
    load(next.find((page) => page.id === openId) ?? next[0] ?? null);
    if (result.records.length) onSavedRef.current();
    return result;
  }

  return {
    ...record,
    adding,
    addError,
    createPage,
    deletePage,
    importPages,
    hasSiteSettings,
    isLoading,
    manifest,
    missing,
    pages,
    pagesFailed,
    refreshRoutes,
    retryPages,
    routeStatus: syncing && routeStatus === "ready" ? "checking" as const : routeStatus,
    selectPage,
    selectedPath,
    selectedRoute,
    selectedId: record.draft?.id ?? null,
    site
  };
}
