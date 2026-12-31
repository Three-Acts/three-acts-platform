import { Fragment, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CalendarBlankIcon, DownloadIcon, EnvelopeSimpleIcon, GlobeSimpleIcon, PencilLineIcon, PlusIcon, SlidersHorizontalIcon, TrashIcon } from "@phosphor-icons/react";
import { cn } from "../lib/class-names";
import type { SiteFeature } from "@three-acts/sdk";
import type { AuthUser } from "@three-acts/sdk/auth";
import { collectionRegistry } from "@three-acts/authoring/cms";
import { useCollectionAccess, useSiteAccess } from "../hooks/use-site-access";
import { isEditorLocked } from "../auth/editor-lock";
import type { CmsSiteFeatures } from "../cms/resolve-backend";
import type { CmsCollectionSummary, CmsRecord } from "../cms/types";
import { formatDayMonth, recordNoun, singularize } from "../lib/format";
import { isTranslatable } from "../lib/languages";
import { MAX_FORMS, OTHER_FORMS_ID } from "../cms/site-forms";
import { isCustomCollection } from "../lib/field-keys";
import { canDeleteEditorRecord } from "../lib/order-editor";
import { canCreate, hasPublishWorkflow, getRecordTitle } from "../lib/records";
import { UNSAVED_ID } from "../lib/unsaved-record";
import { describeDeleteImpact, isReferencedCollection, loadReferenceUses, recordReferenceUses } from "../lib/reference-uses";
import { useUnpublishImpact } from "../components/editor/use-unpublish-impact";
import type { ReferenceUse } from "@three-acts/authoring/cms";
import { DeleteRecordsDialog } from "../components/editor/delete-records-dialog";
import { onOpenSite } from "../components/assets/library-uploads";
import { useCmsBackend, useCmsConnection, useSiteAdministration, useSiteTimeZone } from "../cms/backend-context";
import { journalWarning } from "../lib/journal-warning";
import { BareIconButton, Button, ConfirmDialog, CONTEXT_MENU_HINT, ContextMenu, focusRing, NavItem, TextLanguage, ToastProvider, Tooltip, useToast, ViewportBarrier, type MenuItemOption } from "../components/atoms";
import { CollectionSidebar, RecordListPane, Toolbar, RecordTable, type LeadingRow, type RowGroup } from "../components/workspace";
import { paymentRow } from "../components/finance/payment-row";
import { matchesPayment } from "../cms/payment-recovery";
import { useDocumentTitle } from "../hooks/use-document-title";
import { useOrderPayments } from "../hooks/use-order-payments";
import { CardMenu } from "../components/dashboard/card-menu";
import { DeleteDetailsDialog, type DeleteDetailsAdapter } from "../components/people/delete-details-dialog";
import { EmptyState } from "../components/dashboard/empty-state";
import { CollectionLoadState } from "../components/workspace/collection-load-state";
import { LanguageSwitcher } from "../components/site/language-switcher";
import { SiteRail } from "../components/site/site-rail";
import { SiteTopBar } from "../components/site/site-top-bar";
import { SitePreview } from "../components/site/site-preview";
import { StagingPreviewDialog } from "../components/site/staging-preview-dialog";
import { preparePreview, type PreviewTarget } from "../components/site/preview-document";
import type { SiteSwitcherProps } from "../components/site/site-switcher";
import { areaFromHash, areaGroups, areaHash, collectionArea, FORM_SUBMISSIONS_ID, isAreaEmpty, isCollectionArea, itemFromHash, itemHash, landingCollection, openedFromHash, openedHash, recordDestination, SETTINGS_SECTIONS, SITE_AREAS, type CollectionArea, type OpenedItem, type SettingsSection, type SiteArea } from "../components/site/site-areas";
import * as SitePanel from "../components/site/site-panel";
import { BookingViewOptions, DEFAULT_RECORD_SORT, RecordResultCount, RecordViewOptions } from "../components/workspace/record-filters";
import { BookingLayoutControl, type BookingLayout } from "../components/bookings/booking-layout-control";
import { CapacityText } from "../components/bookings/capacity-ring";
import { askedQuestions } from "../components/forms/answers";
import { bookedFor, bookingForm, bookingGroups, bookingNote, bookingOf, isCancelled } from "../lib/bookings";
import { formRow, formTable, spamQuestions, spamRow, tableQuestions } from "../lib/form-table";
import { SPAM, submissionList } from "../lib/form-submission";
import { matchesField } from "../lib/record-query";
import { canExportRecords, countByForm, formFilter, formLabel, isDefinedForm, listedForms, recordCountLabel, type FormOption } from "../components/forms/submissions";
// Not needed for the first paint: settings screens and the CSV import dialog load on demand.
const SiteSettingsView = retryLazy(() => import("../components/settings").then((module) => ({ default: module.SiteSettingsView })));
const PageSettingsView = retryLazy(() => import("../components/settings").then((module) => ({ default: module.PageSettingsView })));
const CollectionImport = retryLazy(() => import("../components/import/collection-import").then((module) => ({ default: module.CollectionImport })));
const EditorPane = retryLazy(() => import("./editor-pane"));
const AssetsView = retryLazy(() => import("../components/assets/assets-view").then((module) => ({ default: module.AssetsView })));
const SubmissionPane = retryLazy(() => import("../components/forms/submission-pane").then((module) => ({ default: module.SubmissionPane })));
const CollectionEditor = retryLazy(() => import("../components/site-content/collection-editor"));
const CollectionMenuDialog = retryLazy(() => import("../components/site-content/collection-menu-dialogs"));
const FormEditor = retryLazy(() => import("../components/site-content/form-editor"));
const FormMenuDialog = retryLazy(() => import("../components/site-content/form-menu-dialogs"));
const TimeZoneDialog = retryLazy(() => import("../components/site-content/time-zone-dialog"));
const BookingsView = retryLazy(() => import("../components/bookings/bookings-view").then((module) => ({ default: module.BookingsView })));
const DefaultRecipientsDialog = retryLazy(() => import("../components/site-content/default-recipients-dialog"));
const FormBuilder = retryLazy(() => import("../components/forms/form-builder"));
const PaymentPane = retryLazy(() => import("../components/finance/payment-pane").then((module) => ({ default: module.PaymentPane })));
const AnalyticsView = retryLazy(() => import("../components/analytics/analytics-view").then((module) => ({ default: module.AnalyticsView })));
const PeopleView = retryLazy(() => import("../components/people/people-view").then((module) => ({ default: module.PeopleView })));

const editorFallback = (
  <div aria-busy="true" className="grid min-w-0 flex-1 place-items-center bg-cms-bg p-8 text-center">
    <p className="m-0 text-ui text-cms-subtle" role="status">Loading item…</p>
  </div>
);
import { useCollections, useRecordList, useRecordSession, useWorkspace, useWorkspaceActions, useWorkspaceState, WorkspaceProvider } from "../workspace";
import type { BulkIssue, CollectionsView, RecordListView, RecordSessionView } from "../workspace";
import { NavigationGuardProvider, useNavigationGuard } from "../workspace/navigation";
import { SitePublishingProvider } from "../hooks/use-site-publishing";
import type { WorkspaceNotice } from "../workspace/state";
import { LoginLoadingScreen } from "./login-screen";
import { LazyArea, retryLazy } from "../components/atoms/lazy-area";

// Site options are confirmed before mounting the editor. The base areas keep
// their usual positions while collection summaries load.
const registeredAreas = SITE_AREAS.filter(({ id }) => {
  if (id === "pages") return collectionRegistry.some((collection) => collection.settingsView === "pages");
  if (id === "assets") return collectionRegistry.some((collection) => collection.settingsView === "media");
  if (id === "settings") return collectionRegistry.some((collection) => collection.settingsView === "site");
  if (id === "ecommerce") return collectionRegistry.some((collection) => !collection.settingsView && collectionArea(collection.id) === "ecommerce");
  if (id === "forms") return collectionRegistry.some((collection) => collection.id === FORM_SUBMISSIONS_ID);
  return true;
});

const areaFeatures: Partial<Record<SiteArea, SiteFeature>> = {
  analytics: "analytics",
  ecommerce: "commerce",
  forms: "forms",
  people: "auth"
};

/** Areas with their own data, which don't wait for the site's collections. */
const isStandalone = (area: SiteArea) => area === "people" || area === "analytics";

/** The area in the address (`#pages`), or the CMS. */
function openingArea(availableAreas: typeof registeredAreas, hash = window.location.hash): SiteArea {
  const requested = areaFromHash(hash);
  return availableAreas.find(({ id }) => id === requested)?.id ?? "cms";
}

/** Names the browser tab. Apart from the workspace, so that typing a title only renders this. */
function PageTitle({ area, opened, section }: { area: SiteArea; opened?: string; section?: string }) {
  const { site, workspace } = useCmsConnection();
  const collection = useCollections(selectActive);
  const label = SITE_AREAS.find(({ id }) => id === area)?.label;
  const shown = isCollectionArea(area) ? collection : undefined;
  const item = useRecordSession((view) => shown && view.record ? getRecordTitle(shown, view.record) : undefined);
  useDocumentTitle(item ?? opened ?? section, shown?.label ?? label, site?.name, workspace?.name);
  return null;
}

/**
 * Keeps what's open in the address without adding history entries, so a reload or a shared link reopens it.
 * An item that was only just made isn't in it yet: a reload removes one that nothing was typed in.
 */
function showInAddress(area: SiteArea, collectionId: string, recordId: string | null, opened?: OpenedItem) {
  if (opened && (area === "pages" || area === "people")) replaceHash(openedHash(area, opened.id));
  else if (isCollectionArea(area) && recordId && recordId !== UNSAVED_ID && collectionArea(collectionId) === area) replaceHash(itemHash(area, { collectionId, recordId }));
  else replaceHash(areaHash(area, window.location.hash));
}

/** `visited` tells Back and Forward from a link, whose entry in the browser's history is new. */
function replaceHash(hash: string) {
  window.history.replaceState({ ...window.history.state, visited: true }, "", window.location.pathname + window.location.search + hash);
}

const settingsFallback = (
  <main className="grid flex-1 place-items-center p-8 text-center" role="status">
    <p className="m-0 text-ui text-cms-subtle">Loading settings…</p>
  </main>
);

export type SiteSwitcher = Omit<SiteSwitcherProps, "site" | "workspaceName" | "disabled">;

type CmsWorkspaceProps = {
  loadFeatures: (signal: AbortSignal) => Promise<CmsSiteFeatures>;
  onSignOut: () => Promise<void>;
  onOpenWorkspace?: () => void;
  siteSwitcher?: SiteSwitcher;
  user: AuthUser;
};

/**
 * The CMS workspace. State lives in `WorkspaceProvider` (collections, record
 * list, record session) and navigation safety in `NavigationGuardProvider`;
 * this screen only composes the regions that read them.
 */
export function CmsWorkspace({ loadFeatures, ...props }: CmsWorkspaceProps) {
  const { features, revision, refreshFailed, retry } = useSiteAccess(loadFeatures);

  if (features === null) {
    return (
      <main className="grid min-h-dvh place-items-center bg-cms-bg p-6 text-cms-text">
        <section aria-labelledby="site-load-error" className="flex max-w-95 flex-col items-start gap-3">
          <h1 className="m-0 text-ui-lg font-semibold" id="site-load-error">Could not open this site</h1>
          <p className="m-0 text-ui text-cms-muted" role="alert">The site's capabilities could not be loaded. Try again or return to your workspace.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={retry} variant="primary">Try again</Button>
            {props.onOpenWorkspace && <Button onClick={props.onOpenWorkspace}>Back to workspace</Button>}
          </div>
        </section>
      </main>
    );
  }

  return (
    <ToastProvider>
      <ViewportBarrier>
        {/* Reads the site's collections while its capabilities are still on their way. */}
        <WorkspaceProvider>
          {features === undefined ? <LoginLoadingScreen label="Loading site capabilities…" /> : (
            <NavigationGuardProvider>
              <WorkspaceScreen {...props} features={features} revision={revision} retryAccess={refreshFailed ? retry : undefined} />
            </NavigationGuardProvider>
          )}
        </WorkspaceProvider>
      </ViewportBarrier>
    </ToastProvider>
  );
}

const selectActive = (view: CollectionsView) => view.active;
const selectInboxAvailable = (view: CollectionsView) => view.items.some(({ id }) => id === FORM_SUBMISSIONS_ID);
const selectInboxUnread = (view: CollectionsView) => Boolean(view.items.find(({ id }) => id === FORM_SUBMISSIONS_ID)?.unreadSubmissions);
const selectGroups = (view: CollectionsView) => view.groups;
const selectSettingsCollections = (view: CollectionsView) => view.settingsCollections;
const selectSelectedId = (view: RecordSessionView) => view.selectedId;
const selectIsUntouchedNew = (view: RecordSessionView) => view.isUntouchedNew;
const selectHasRecord = (view: RecordSessionView) => view.record !== null;

const skipLinkClass = cn(
  "sr-only z-70 rounded-cms bg-cms-raised px-3 py-2 text-ui font-medium text-cms-text",
  "focus:not-sr-only focus:absolute focus:left-2 focus:top-14 focus:px-3 focus:py-2",
  focusRing
);

function skipTo(event: { preventDefault: () => void }, selector: string) {
  event.preventDefault();
  document.querySelector<HTMLElement>(selector)?.focus();
}

type WorkspaceScreenProps = Omit<CmsWorkspaceProps, "loadFeatures"> & { features: CmsSiteFeatures; revision: number; retryAccess?: () => void };

function WorkspaceScreen({ features: { features, managesShopAccounts, managesAnalytics, operations }, onOpenWorkspace, onSignOut, revision, retryAccess, siteSwitcher, user }: WorkspaceScreenProps) {
  const inboxAvailable = useCollections(selectInboxAvailable);
  const inboxUnread = useCollections(selectInboxUnread);
  const siteLanguage = useWorkspaceState((state) => state.languages.original);
  const inboxSuspended = useWorkspaceState((state) => state.collections.inboxSuspended);
  const registryError = useWorkspaceState((state) => state.collections.loadError);
  const loadingCollections = useCollections(selectCollectionsLoading);
  const availableAreas = registeredAreas.filter(({ id }) => {
    // It keeps its place until the collections say there's no inbox, so that the ones under it don't move.
    if (id === "forms" && !inboxAvailable && !loadingCollections) return false;
    if (id === "people" && (operations === false || managesShopAccounts === false)) return false;
    const feature = areaFeatures[id];
    return feature === undefined || features.includes(feature);
  }).map((item) => item.id === "forms" && inboxUnread ? { ...item, badge: true } : item);
  const { actions, store, views } = useWorkspace();
  const { guard, isSettingsDirty, setSettingsDirty } = useNavigationGuard();
  const activeCollection = useCollections(selectActive);
  const settingsCollections = useCollections(selectSettingsCollections);
  const collectionGroups = useCollections(selectGroups);
  const selectedRecordId = useRecordSession(selectSelectedId);
  const isUntouchedNew = useRecordSession(selectIsUntouchedNew);
  const hasRecord = useRecordSession(selectHasRecord);
  const openPaymentId = useWorkspaceState(selectOpenPayment);
  // The dashboard's "Site settings" opens a site with `#site-settings`.
  const [area, setArea] = useState<SiteArea>(() =>
    features.includes("forms") && areaFromHash(window.location.hash) === "forms" ? "forms" : openingArea(availableAreas)
  );
  const requestedItem = useRef(itemFromHash(window.location.hash));
  /** Goes up when a link is followed: its item opens, and People and Analytics start again from the address. */
  const [addressReads, setAddressReads] = useState(0);
  const administration = useSiteAdministration();
  const openForm = useRecordList(selectFieldFilter)?.value;
  /** Each booking form keeps its table or calendar while someone looks at another. */
  const [bookingLayouts, setBookingLayouts] = useState<Record<string, BookingLayout>>({});
  // The collection or form being made or changed, in place of its records. `beside` is the one open in the
  // list then: opening anything else closes the editor.
  const [editor, setEditor] = useState<{ area: SiteArea; id?: string; beside: string | undefined } | null>(null);
  const [contentMenu, setContentMenu] = useState<ContentMenu | null>(null);
  // A dialog belongs to the area it was opened in; a failed one mustn't follow to the next.
  const [menuArea, setMenuArea] = useState(area);
  if (menuArea !== area) {
    setMenuArea(area);
    setContentMenu(null);
  }
  const managesCollections = administration?.manageCollections === true;
  const editCollection = (id?: string) => guard(() => {
    actions.session.select(null);
    if (id) actions.collections.select(id);
    setEditor({ area: "cms", id, beside: id ?? views.collections(store.get()).activeId });
  });
  const editForm = (id?: string) => guard(() => {
    actions.session.select(null);
    if (id) actions.list.setFieldFilter(formFilter(id));
    setEditor({ area: "forms", id, beside: id ?? openForm });
  });
  // Back to the collection or form that's open, so the keyboard carries on from there.
  const closeEditor = () => {
    setEditor(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-site-panel] [aria-current=page]")?.focus());
  };
  const editMenu = (edit: () => void, open: (action: "rename" | "delete") => void): MenuItemOption[] => [
    { label: "Edit…", icon: <SlidersHorizontalIcon size={14} />, onSelect: edit },
    { label: "Rename…", icon: <PencilLineIcon size={14} />, onSelect: () => open("rename") },
    { label: "Delete…", icon: <TrashIcon size={14} />, danger: true, onSelect: () => open("delete") }
  ];
  const collectionMenuFor = managesCollections ? ({ id, label, fields }: CmsCollectionSummary) => isCustomCollection(id)
    // Every item's title and web address aren't fields someone added.
    ? editMenu(() => editCollection(id), (action) => setContentMenu({ kind: "collection", action, collection: { id, label, fields: fields.length - 2 } })) : undefined : undefined;
  const formMenuFor = ({ label, value: id }: FormOption, defined: boolean, messages: number, spam: number) => {
    if (id === OTHER_FORMS_ID || id === SPAM) return undefined;
    const items = editMenu(() => editForm(id), (action) => setContentMenu({ kind: "form", action, form: { id, label, messages, spam } }));
    // The website sets up the others, so only who hears about them can change here.
    return defined ? items : items.slice(0, 1);
  };
  const [preview, setPreview] = useState<{ target?: PreviewTarget } | null>(null);
  // Without a renderer, drafts are shown on the staging site instead.
  const [stagingPreview, setStagingPreview] = useState<{ target?: PreviewTarget } | null>(null);
  const lacksRenderer = useRef(false);
  /** What the page list, the site settings or People has open. The last area's is still here while the next one loads. */
  const [lastOpened, setOpened] = useState<OpenedItem>();
  const opened = lastOpened?.area === area ? lastOpened : undefined;
  const selectedSettingsId = opened?.id || undefined;
  const [preparingPreview, setPreparingPreview] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);
  const toast = useToast();
  // A file that failed to upload on a site since left is said here, where it can be read.
  const connection = useCmsConnection();
  const siteKey = `${connection.workspace?.key}/${connection.site?.slug}`;
  useEffect(() => onOpenSite(user.email, siteKey, (notice) => {
    window.setTimeout(() => toast.push({ tone: "error", emphasis: "tinted", ...notice }), 0);
  }), [siteKey, toast, user.email]);
  const activeId = useCollections(selectActiveId);
  useCollectionAccess(operations, revision, loadingCollections);
  // The API says who may settle payments. The mock has no such capability and answers for itself.
  const { backend } = useCmsConnection();
  const payments = useOrderPayments(area === "ecommerce" && activeId === "orders" && (operations ?? backend.name === "mock"));
  const openPayment = payments.attempts.find(({ id }) => id === openPaymentId);
  const itemOpen = selectedRecordId !== null || openPayment !== undefined;

  const listed = area === "forms" ? openForm : activeId;
  if (editor && (area !== editor.area || selectedRecordId !== null || (editor.beside !== undefined && listed !== editor.beside))) setEditor(null);
  // The first form opens by itself once the messages load, which may be after "New form".
  else if (editor && listed !== editor.beside) setEditor({ ...editor, beside: listed });

  const builtInNames = collectionGroups.flatMap(({ collections }) => collections).filter(({ id }) => !isCustomCollection(id)).map(({ label }) => label);
  const siteSettingsCollection = settingsCollections.find((collection) => collection.settingsView === "site");
  const redirectRulesCollection = settingsCollections.find((collection) => collection.settingsView === "redirects");
  const mediaCollection = settingsCollections.find((collection) => collection.settingsView === "media");
  const pageSettingsCollection = settingsCollections.find((collection) => collection.settingsView === "pages");
  const settingsCollection = area === "settings" ? siteSettingsCollection : area === "pages" ? pageSettingsCollection : area === "assets" ? mediaCollection : undefined;
  const collectionView = isCollectionArea(area);
  const emptyArea = isCollectionArea(area) && isAreaEmpty(area, activeCollection?.id ?? "", collectionGroups);
  const [retrying, setRetrying] = useState(false);
  const missingSection = !collectionView && !settingsCollection;
  const standalone = isStandalone(area) ? area : undefined;
  const registryStatus = standalone ? undefined
    : loadingCollections || retrying ? "checking"
    : registryError || missingSection ? "failed" : undefined;
  const collectionStatus = inboxSuspended ?? registryStatus;
  const availableIds = availableAreas.map(({ id }) => id).join(" ");
  if (standalone && !availableIds.split(" ").includes(standalone)) setArea("cms");
  if (area === "forms" && !registryStatus && !inboxAvailable) setArea("cms");
  const previousArea = useRef(area);
  const accessNotice = useRef<{ area: SiteArea; toast: string } | undefined>(undefined);
  const retryFocused = useRef(false);
  const accessRetry = useRef<HTMLButtonElement>(null);
  const restoreRetryFocus = useRef(false);
  useEffect(() => {
    if (collectionStatus || !restoreRetryFocus.current || isEditorLocked()) return;
    restoreRetryFocus.current = false;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>('nav[aria-label="Site"] [aria-current="page"]')?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [collectionStatus]);
  useEffect(() => {
    const available = availableIds.split(" ");
    if (accessNotice.current && available.includes(accessNotice.current.area)) {
      toast.dismiss(accessNotice.current.toast);
      accessNotice.current = undefined;
    }
    const lost = isStandalone(previousArea.current) && !available.includes(previousArea.current) ? previousArea.current : undefined;
    previousArea.current = area;
    const recovered = !retryAccess && retryFocused.current;
    if (recovered) retryFocused.current = false;
    if ((!lost && !recovered) || isEditorLocked()) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) (accessRetry.current ?? document.querySelector<HTMLElement>('nav[aria-label="Site"] [aria-current="page"]'))?.focus();
      if (lost && !retryAccess) accessNotice.current = { area: lost, toast: toast.push({
        tone: "info", title: `${SITE_AREAS.find(({ id }) => id === lost)!.label} is no longer available`, description: "Ask a site administrator about access.", duration: 8000
      }) };
    });
    return () => cancelAnimationFrame(frame);
  }, [area, availableIds, retryAccess, toast]);
  const showOpenInAddress = useCallback(
    () => showInAddress(area, activeId, isUntouchedNew ? null : selectedRecordId, opened),
    [activeId, area, isUntouchedNew, opened, selectedRecordId]
  );
  useEffect(() => {
    const item = requestedItem.current;
    if (!item || loadingCollections || registryError) return;
    if (item.collectionId === FORM_SUBMISSIONS_ID && !inboxAvailable) {
      requestedItem.current = null;
      showOpenInAddress();
      toast.push({ tone: "error", title: "This inbox isn’t available", description: "Ask a site administrator about access." });
    } else if (activeId === item.collectionId) {
      requestedItem.current = null;
      actions.session.select(item.recordId);
    } else if (views.collections(store.get()).items.some(({ id }) => id === item.collectionId)) {
      actions.collections.select(item.collectionId);
    } else {
      requestedItem.current = null;
      showOpenInAddress();
      toast.push({ tone: "error", title: "This item is no longer available", description: "It may have been deleted, or you may not have access." });
    }
  }, [actions, activeId, addressReads, inboxAvailable, loadingCollections, registryError, showOpenInAddress, store, toast, views]);
  // A fresh settings screen reads newly published values or opens the exact
  // page chosen in the queue, even when another page was already open.
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [settingsEntry, setSettingsEntry] = useState<{ revision: number; recordId?: string; redirectId?: string }>(() => ({ revision: 0, recordId: openedFromHash("pages", window.location.hash) }));
  // The collection last open in each collection area, so the rail reopens it.
  const [lastOpen, setLastOpen] = useState<Partial<Record<CollectionArea, string>>>({});
  // The rail follows the open collection: a reference into another area's
  // collection (an article's product) moves to that area. Collections no
  // panel lists (customers, reviews) open where you are. The first id is the
  // store's default, which the opening area may not own; the effect below lands it.
  const [followedId, setFollowedId] = useState(activeId);
  if (activeId !== followedId) {
    setFollowedId(activeId);
    const owner = collectionArea(activeId);
    if (owner) setLastOpen((current) => (current[owner] === activeId ? current : { ...current, [owner]: activeId }));
    if (followedId !== "" && owner && isCollectionArea(area) && owner !== area && availableAreas.some(({ id }) => id === owner)) setArea(owner);
  }
  // The publish pipeline flips queued records to published server-side, so
  // both the record list and the collection summaries (queued counts, the
  // sidebar's per-collection totals) need a refetch once it settles.
  // Pending edits in the open record are saved before the queue is published.
  const handleBeforePublish = useCallback(() => actions.session.flush(), [actions]);
  const handlePublished = useCallback(() => {
    void actions.list.refresh();
    void actions.collections.refresh();
    // Site settings stay on the page they show. Pages need theirs named.
    if (!isSettingsDirty) setSettingsEntry(({ revision }) => ({ revision: revision + 1, recordId: area === "pages" ? selectedSettingsId : undefined }));
  }, [actions, area, isSettingsDirty, selectedSettingsId]);
  // The site's languages are one of its settings.
  const handleSettingsSaved = useCallback(() => {
    void actions.languages.load();
    void actions.collections.refresh();
  }, [actions]);
  const handleRestored = useCallback(() => {
    void actions.list.refresh();
    handleSettingsSaved();
  }, [actions, handleSettingsSaved]);

  // A link to an area (`#ecommerce`) lands on one of its collections once they load,
  // and so does deleting the collection that's open.
  const openIsGone = !loadingCollections && activeId !== "" && !activeCollection;
  useEffect(() => {
    const owner = collectionArea(activeId);
    if (requestedItem.current || !isCollectionArea(area) || (!openIsGone && (owner === null || owner === area))) return;
    const target = landingCollection(area, views.collections(store.get()).groups, lastOpen[area]);
    if (target) actions.collections.select(target);
  }, [actions, activeId, area, lastOpen, openIsGone, store, views]);

  useEffect(() => {
    if (!requestedItem.current) showOpenInAddress();
  }, [showOpenInAddress]);

  useEffect(() => () => previewRequest.current?.abort(), [activeId, area, isSettingsDirty, selectedSettingsId]);

  async function togglePreview() {
    if (preview) {
      setPreview(null);
      return;
    }
    if (previewRequest.current) return;
    if (isSettingsDirty) {
      toast.push({ tone: "error", title: "Save your settings before previewing", description: "The preview uses saved drafts." });
      return;
    }
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreparingPreview(true);
    try {
      const target = await preparePreview(
        actions.session.flush,
        () => views.session(store.get()),
        Boolean(collectionView && activeCollection && hasPublishWorkflow(activeCollection))
      );
      if (controller.signal.aborted) return;
      const settingsTarget = (area === "pages" || area === "settings") && selectedSettingsId && settingsCollection
        ? { collectionId: settingsCollection.id, recordId: selectedSettingsId }
        : undefined;
      const show = lacksRenderer.current ? setStagingPreview : setPreview;
      show({ target: settingsTarget ?? target });
    } catch {
      if (!controller.signal.aborted) {
        toast.push({
          tone: "error", emphasis: "tinted", title: "Couldn’t open the preview",
          description: "Save or resolve the open item, then try again. Your editor is still open.",
          duration: 8000
        });
      }
    } finally {
      previewRequest.current = null;
      setPreparingPreview(false);
    }
  }

  function handleAreaChange(next: SiteArea) {
    if (next === area || !availableAreas.some(({ id }) => id === next)) return;
    guard(() => {
      // Opening a collection area lands on the collection last open there, or its first.
      const current = views.collections(store.get()).activeId;
      if (isCollectionArea(next) && collectionArea(current) !== next) {
        const target = landingCollection(next, views.collections(store.get()).groups, lastOpen[next]);
        if (target) actions.collections.select(target);
      }
      if (next === "pages" || next === "settings" || next === "assets") setSettingsEntry(({ revision }) => ({ revision }));
      setArea(next);
    });
  }

  function openWorkspaceRecord(collectionId: string, recordId: string) {
    const collection = views.collections(store.get()).items.find(({ id }) => id === collectionId);
    const target = collection && recordDestination(collection, recordId);
    if (!target || (target.area === "settings" && !siteSettingsCollection) || !availableAreas.some(({ id }) => id === target.area)) {
      toast.push({ tone: "error", title: "This item is no longer available", description: "Refresh the workspace to see what’s there now." });
      return;
    }
    guard(() => {
      setPreview(null);
      setArea(target.area);
      if ("entry" in target) {
        setSettingsEntry(({ revision }) => ({ revision: revision + 1, ...target.entry }));
        return;
      }
      actions.collections.select(collectionId);
      // Selecting the current collection preserves its filters. Clear them
      // so the item is visible in the list beside the editor as well.
      actions.list.resetView();
      actions.list.setFieldFilter(null);
      actions.session.select(recordId);
    });
  }

  // A link pasted into this tab, or Back, only changes the end of the address. That doesn't load the page again.
  const followAddress = useEffectEvent(() => {
    // The sign-in dialog keeps the address of what is open behind it. Nothing may open over that dialog.
    if (isEditorLocked()) return;
    const { hash } = window.location;
    // Not an address of ours.
    if (hash && !areaFromHash(hash)) return showOpenInAddress();
    const isReturn = window.history.state?.visited === true;
    let waited = false;
    let arrived = false;
    guard(() => {
      if (isEditorLocked()) return;
      if (waited && isReturn) return window.history.back();
      arrived = true;
      const item = itemFromHash(hash);
      const next = openingArea(availableAreas, hash);
      requestedItem.current = item;
      setPreview(null);
      setStagingPreview(null);
      setArea(next);
      if (item) {
        // The list beside the item has to show it.
        actions.list.resetView();
        actions.list.setFieldFilter(null);
      } else if (isCollectionArea(next)) actions.session.select(null);
      // Settings, Pages, People and Analytics read the rest themselves.
      replaceHash(item || !isCollectionArea(next) ? hash : areaHash(next, ""));
      setSettingsEntry(({ revision }) => ({ revision: revision + 1, recordId: openedFromHash("pages", hash) }));
      setAddressReads((count) => count + 1);
    });
    if (arrived) return;
    // Leaving takes a save or a question first. The address names what is open until then. Back has
    // already moved to an earlier entry, which stays as it is: this goes after it.
    waited = true;
    if (isReturn) window.history.pushState(window.history.state, "");
    showOpenInAddress();
  });
  useEffect(() => {
    const follow = () => followAddress();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  function handleSignOutRequest(): Promise<void> {
    guard(() => void onSignOut());
    return Promise.resolve();
  }

  const guardedSwitcher = siteSwitcher && {
    ...siteSwitcher,
    onChange: (slug: string) => guard(() => siteSwitcher.onChange(slug)),
    onNewSite: siteSwitcher.onNewSite && (() => guard(() => siteSwitcher.onNewSite?.())),
    onAllWorkspaces: siteSwitcher.onAllWorkspaces && (() => guard(() => siteSwitcher.onAllWorkspaces?.()))
  };

  function openMessages(form?: string) {
    guard(() => {
      setArea("forms");
      actions.collections.select(FORM_SUBMISSIONS_ID);
      actions.list.setFieldFilter(form ? formFilter(form) : null);
    });
  }

  /** Settings opens on the section in the address. */
  function openSettings(section: SettingsSection) {
    guard(() => {
      setPreview(null);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#settings/${section}`);
      setSettingsEntry(({ revision }) => ({ revision: revision + 1 }));
      setArea("settings");
    });
  }

  // The language never disappears from the top bar. Where it changes nothing, it says so.
  const shownCollection = collectionView ? activeCollection : settingsCollection;
  const sharedReason = preview || loadingCollections ? undefined
    : area === "settings" && !SETTINGS_SECTIONS.find(({ id }) => id === settingsSection)?.translated ? "These settings are the same in every language."
    : isTranslatable(shownCollection) ? undefined
    : `${(collectionView && activeCollection?.label) || availableAreas.find(({ id }) => id === area)?.label} are the same in every language.`;

  function renderTopBar(pageControls?: ReactNode, deviceControls?: ReactNode) {
    const loadingItem = !preview && collectionView && selectedRecordId && !hasRecord;
    return (
      <SiteTopBar
        languages={<LanguageSwitcher onManage={() => openSettings("languages")} sharedReason={sharedReason} />}
        localReview={{
          flush: async () => {
            if (isSettingsDirty) throw new Error("Save your settings before staging the local release.");
            return handleBeforePublish();
          },
          onPublished: handlePublished
        }}
        onOpenRecord={openWorkspaceRecord}
        onOpenWorkspace={onOpenWorkspace ? () => guard(onOpenWorkspace) : undefined}
        onTogglePreview={loadingItem ? undefined : () => void togglePreview()}
        onSignOut={handleSignOutRequest}
        pageControls={pageControls}
        preparingPreview={preparingPreview}
        deviceControls={deviceControls}
        switcher={guardedSwitcher}
        user={user}
      />
    );
  }

  return (
    <SitePublishingProvider beforePublish={handleBeforePublish} onPublished={handlePublished} person={user.email}>
    <TextLanguage value={siteLanguage}>
    <div className="cms-workspace relative flex h-dvh flex-col overflow-clip bg-cms-bg text-ui text-cms-text">
      {(openPayment || (selectedRecordId && hasRecord)) && collectionView && !emptyArea && !preview ? (
        <a
          className={skipLinkClass}
          href="#record-editor"
          onClick={(event) => {
            event.preventDefault();
            document.querySelector<HTMLElement>("#record-editor [data-record-heading]")?.focus();
          }}
        >
          Skip to editor
        </a>
      ) : null}
      {!itemOpen && collectionView && !preview && activeCollection && !emptyArea ? (
        // The table view: past the top bar and the collection list, to the records and to New.
        <nav aria-label="Skip links" className="contents">
          <a className={skipLinkClass} href="#records" onClick={(event) => skipTo(event, '[role="grid"] [role="row"][tabindex="0"]')}>
            Skip to items
          </a>
          {canCreate(activeCollection) ? (
            <a className={skipLinkClass} href="#records" onClick={(event) => skipTo(event, '[data-toolbar-action="create"]')}>
              Skip to New {singularize(activeCollection.label)}
            </a>
          ) : null}
        </nav>
      ) : null}
      <PageTitle area={area} opened={opened?.name} section={area === "settings" ? SETTINGS_SECTIONS.find(({ id }) => id === settingsSection)?.label : undefined} />
      <ErrorToasts />
      <NoticeToasts />
      <BulkIssueToast />
      {retryAccess && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-cms-line bg-cms-surface px-3 py-1.5">
          <span role="alert">We couldn’t verify your access. Admin tools are hidden until we can check again.</span>
          <Button onClick={retryAccess} onFocus={() => { retryFocused.current = true; }} ref={accessRetry}>Try again</Button>
        </div>
      )}
      {preview ? <SitePreview features={features} onUnavailable={() => {
        lacksRenderer.current = true;
        setPreview(null);
        setStagingPreview(preview);
      }} renderTopBar={renderTopBar} target={preview.target} /> : renderTopBar()}
      {/* Keep the editor mounted to preserve selection, scroll and undo state. */}
      <div className="flex min-h-0 flex-1" hidden={preview !== null}>
        <SiteRail active={area} items={availableAreas} onSelect={handleAreaChange} />
        {collectionView && !collectionStatus && !emptyArea ? (
          <Sidebar
            area={area}
            forms={administration?.manageSite ? {
              menuFor: formMenuFor,
              onDefaultRecipients: () => setContentMenu({ kind: "recipients" }),
              onTimeZone: () => setContentMenu({ kind: "time-zone" }),
              onNew: () => editForm()
            } : undefined}
            menuFor={area === "cms" ? collectionMenuFor : undefined}
            onNew={area === "cms" && managesCollections ? () => editCollection() : undefined}
            onOpen={() => setEditor(null)}
          />
        ) : null}

        {collectionStatus ? (
          <main className="grid flex-1 place-items-center p-8 text-center">
            <CollectionLoadState
              description={inboxSuspended ? "Submissions stay hidden until we can confirm your access." : registryError || "This site didn’t return the requested collection. Retry or choose another section."}
              loading={collectionStatus === "checking"}
              onRetry={() => {
                restoreRetryFocus.current = true;
                setRetrying(true);
                void actions.collections.refresh().finally(() => setRetrying(false));
              }}
              status={inboxSuspended ? "Checking access…" : "Loading collections…"}
              title={inboxSuspended ? "We couldn’t check your inbox access" : registryError ? "We couldn’t load collections" : "This section isn’t available"}
            />
          </main>
        ) : standalone ? (
          <main className="relative flex min-h-0 min-w-0 flex-1">
            <LazyArea fallback={settingsFallback} resetKey={area}>
              {standalone === "people" ? <PeopleView key={addressReads} onOpenedChange={setOpened} /> : <AnalyticsView key={addressReads} onOpenSettings={() => openSettings("analytics")} onOpenMessages={inboxAvailable ? openMessages : undefined} />}
            </LazyArea>
          </main>
        ) : settingsCollection ? (
          // Pages and Settings bring their own panel (the page list, the settings sections).
          <main className="relative flex min-h-0 min-w-0 flex-1">
            <LazyArea fallback={settingsFallback} resetKey={area}>
            {area === "assets" ? (
              <AssetsView
                collection={settingsCollection}
                initialRecordId={settingsEntry.recordId}
                key={`${settingsCollection.id}-${settingsEntry.revision}`}
                onOpenRecord={openWorkspaceRecord}
              />
            ) : area === "pages" ? (
              <PageSettingsView
                collection={settingsCollection}
                initialRecordId={settingsEntry.recordId}
                key={`${settingsCollection.id}-${settingsEntry.revision}`}
                onDirtyChange={setSettingsDirty}
                onSaved={actions.collections.refresh}
                onSelectionChange={setOpened}
              />
            ) : (
              <SiteSettingsView
                analyticsEnabled={managesAnalytics !== false}
                collection={settingsCollection}
                initialRecordId={settingsEntry.recordId}
                initialRedirectId={settingsEntry.redirectId}
                key={`${settingsCollection.id}-${settingsEntry.revision}`}
                onDirtyChange={setSettingsDirty}
                onRestored={handleRestored}
                onSaved={handleSettingsSaved}
                onSectionChange={setSettingsSection}
                onSelectionChange={setOpened}
                onTimeZoneChanged={() => void actions.collections.refresh()}
                redirectCollection={redirectRulesCollection}
                sells={features.includes("commerce")}
              />
            )}
            </LazyArea>
          </main>
        ) : editor && administration ? (
          <main className="relative flex min-h-0 min-w-0 flex-1">
            <LazyArea fallback={editorFallback} onClose={closeEditor} resetKey={editor.id ?? "new"}>
              {editor.area === "forms" ? <OpenFormEditor
                administration={administration}
                id={editor.id}
                key={editor.id ?? "new"}
                onClose={closeEditor}
                onSaved={(opened) => {
                  closeEditor();
                  void actions.collections.refresh().then(() => { if (opened) actions.list.setFieldFilter(formFilter(opened)); });
                }}
              /> : <CollectionEditor
                content={administration.content}
                id={editor.id}
                key={editor.id ?? "new"}
                onClose={closeEditor}
                onSaved={(opened) => {
                  closeEditor();
                  void actions.collections.refresh().then(() => { if (opened) actions.collections.select(opened); });
                }}
                onFieldsChanged={() => void actions.collections.refresh()}
                taken={builtInNames}
              />}
            </LazyArea>
          </main>
        ) : !emptyArea && activeCollection && isCollectionArea(area) && collectionArea(activeCollection.id) !== area && collectionArea(activeCollection.id) !== null ? (
          // A moment while a link to an area lands on one of its own collections.
          <main className="flex-1" />
        ) : activeCollection && !emptyArea ? (
          // Clipped so the editor's enter motion (a few px of translate) never widens the page.
          <main className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <section
              aria-label={`${activeCollection.label} list`}
              className={cn(
                "flex min-h-0 flex-col border-r border-cms-line-strong",
                // Beside an open record the list narrows to a title pane (wider
                // than the sidebar so titles stay readable).
                itemOpen ? "hidden w-72 shrink-0 xl:flex" : "min-w-0 flex-1"
              )}
            >
              {itemOpen
                ? <ListPane collection={activeCollection} payments={payments} />
                : <CollectionView
                  collection={activeCollection}
                  key={activeCollection.id}
                  layout={bookingLayouts[openForm ?? ""] ?? "table"}
                  onLayout={(layout) => { if (openForm) setBookingLayouts((current) => ({ ...current, [openForm]: layout })); }}
                  payments={payments}
                />}
            </section>

            {openPayment ? (
              <LazyArea fallback={editorFallback} resetKey={openPayment.id}>
                <PaymentPane attempt={openPayment} key={openPayment.id} onDecide={payments.decide} />
              </LazyArea>
            ) : null}
            {selectedRecordId ? (
              <LazyArea fallback={editorFallback} keepsDraft={activeCollection.id !== FORM_SUBMISSIONS_ID} resetKey={selectedRecordId}>
                {activeCollection.id === FORM_SUBMISSIONS_ID ? <SubmissionPane key={selectedRecordId} /> : <EditorPane hasRecord={hasRecord} />}
              </LazyArea>
            ) : null}
          </main>
        ) : (
          <main className="grid flex-1 place-items-center p-8 text-center">
            <div className="w-full max-w-lg">
              <EmptyState
                action={area === "cms" && managesCollections ? <Button onClick={() => editCollection()} variant="primary">Create a collection</Button> : <Button onClick={() => {
                  setRetrying(true);
                  void actions.collections.refresh().finally(() => setRetrying(false));
                }}>Refresh collections</Button>}
                description={area === "cms" && managesCollections ? "A collection holds one kind of content, such as team members or events." : "Collections will appear here when they’re added to this website."}
                icon="rail-database"
                title="No collections yet"
              />
            </div>
          </main>
        )}
      </div>
      {contentMenu && administration ? (
        <LazyArea className="fixed inset-x-4 bottom-4 z-60 mx-auto max-w-md rounded-cms border border-cms-line-strong bg-cms-surface p-4" fallback={null} onClose={() => setContentMenu(null)} resetKey={contentMenu}>
          {contentMenu.kind === "recipients" ? <DefaultRecipientsDialog administration={administration} onClose={() => setContentMenu(null)} />
            : contentMenu.kind === "time-zone" ? <TimeZoneDialog content={administration.content} onChanged={() => void actions.collections.refresh()} onClose={() => setContentMenu(null)} />
            : contentMenu.kind === "form" ? <FormMenuDialog
              action={contentMenu.action}
              content={administration.content}
              form={contentMenu.form}
              onChanged={() => void actions.collections.refresh()}
              onClose={() => setContentMenu(null)}
            /> : <CollectionMenuDialog
              action={contentMenu.action}
              collection={contentMenu.collection}
              content={administration.content}
              onChanged={() => void actions.collections.refresh()}
              onClose={() => setContentMenu(null)}
              taken={builtInNames}
            />}
        </LazyArea>
      ) : null}
      {stagingPreview ? (
        <StagingPreviewDialog
          collection={settingsCollection ?? activeCollection}
          finalFocus={() => document.querySelector<HTMLElement>("[data-preview-toggle]") ?? true}
          onClose={() => setStagingPreview(null)}
          onSetUp={administration?.manageSite ? () => {
            setStagingPreview(null);
            openSettings("publishing");
          } : undefined}
          target={stagingPreview.target}
        />
      ) : null}
    </div>
    </TextLanguage>
    </SitePublishingProvider>
  );
}

/** A dialog opened from the panel's menus. */
type ContentMenu =
  | { kind: "collection"; action: "rename" | "delete"; collection: { id: string; label: string; fields: number } }
  | { kind: "form"; action: "rename" | "delete"; form: { id: string; label: string; messages: number; spam: number } }
  | { kind: "recipients" }
  | { kind: "time-zone" };

/** Surfaces each workspace error once as a toast, then clears it. */
function ErrorToasts() {
  const toast = useToast();
  const { clearError } = useWorkspaceActions();
  const error = useWorkspaceState(selectError);

  useEffect(() => {
    if (!error) return;
    // Base UI's toast `add` flushes synchronously, which React rejects from
    // inside an effect body, so hand it to the next task. Deliberately not
    // cancelled in a cleanup: clearing the error below re-runs this effect,
    // and a cleanup would cancel the toast before it ever showed.
    const message = error;
    window.setTimeout(() => {
      toast.push({ tone: "error", emphasis: "tinted", title: "Something went wrong", description: message, duration: 8000 });
    }, 0);
    // Reset back to null so the next error — even with identical text —
    // is a genuine state transition the toast effect will react to.
    clearError();
  }, [clearError, error, toast]);

  return null;
}

const selectError = (state: { error: string | null }) => state.error;
const selectNotice = (state: { notice: WorkspaceNotice | null }) => state.notice;

/** Confirms completed actions once ("Deleted “…”", "Exported 2 articles"), then clears. */
function NoticeToasts() {
  const toast = useToast();
  const { store } = useWorkspace();
  const workspace = useCmsConnection().workspace?.slug;
  const { clearNotice } = useWorkspaceActions();
  const notice = useWorkspaceState(selectNotice);
  const inboxOpen = useCollections(selectActiveId) === FORM_SUBMISSIONS_ID;
  const inboxAvailable = useCollections(selectInboxAvailable);
  const inboxNotices = useRef(new Set<string>());

  useEffect(() => {
    if (inboxAvailable) return;
    const ids = [...inboxNotices.current];
    inboxNotices.current.clear();
    if (ids.length) window.setTimeout(() => ids.forEach((id) => toast.dismiss(id)), 0);
  }, [inboxAvailable, toast]);

  useEffect(() => {
    if (!notice) return;
    const message = notice;
    window.setTimeout(() => {
      if (typeof message !== "string" && "inboxAccessChanged" in message) {
        toast.push({ tone: "info", title: "Inbox access changed", description: "Ask a site administrator if you need access to Forms.", duration: 8000 });
      } else if (typeof message !== "string" && "journalRebuildFailures" in message) {
        toast.push(journalWarning(workspace, message.journalRebuildFailures, "withdraw"));
      } else {
        if (inboxOpen && !store.get().collections.items.some(({ id }) => id === FORM_SUBMISSIONS_ID)) return;
        const id: string = toast.push({
          tone: "success", ...(typeof message === "string" ? { title: message } : message), duration: 4000,
          onClose: () => inboxNotices.current.delete(id)
        });
        if (inboxOpen) inboxNotices.current.add(id);
      }
    }, 0);
    clearNotice();
  }, [clearNotice, inboxOpen, notice, store, toast, workspace]);

  return null;
}

const selectBulkIssue = (view: RecordListView) => view.bulkIssue;

/**
 * A refused bulk status change, as a persistent error toast (bottom right, over
 * the table rather than pushing it down): which items failed and why — each
 * name opens the item, where its refused fields can be completed — and the
 * option to go ahead with the others. It expires when the selection changes
 * or the editor dismisses it or starts another bulk change.
 */
function BulkIssueToast() {
  const toast = useToast();
  const { guard } = useNavigationGuard();
  const { list, session } = useWorkspaceActions();
  const issue = useRecordList(selectBulkIssue);
  const toastId = useRef<string | null>(null);
  const latest = useRef(issue);

  useEffect(() => {
    latest.current = issue;
    // Base UI's toast calls flush synchronously, which React rejects inside an
    // effect body, so they run on the next task (see ErrorToasts).
    if (!issue) {
      const id = toastId.current;
      toastId.current = null;
      if (id) window.setTimeout(() => toast.dismiss(id), 0);
      return;
    }
    const verbs = bulkVerbs[issue.status];
    const total = issue.records.length + issue.otherIds.length;
    const openRecord = (recordId: string) => {
      const refused = issue.records.find((record) => record.id === recordId);
      guard(() => {
        if (refused) session.setPendingStatusIssue(recordId, { action: issue.status, message: refused.message, fields: refused.fields ?? [] });
        session.select(recordId);
      });
    };
    const options = {
      tone: "error" as const,
      emphasis: "tinted" as const,
      title: issue.records.length ? `${verbs.cant} ${issue.records.length} of ${total}. Nothing was changed.` : `${verbs.cant} the selected items.`,
      description: issue.records.length ? undefined : `${issue.message} Nothing was changed.`,
      content: issue.records.length ? <RefusedRecords onOpen={openRecord} records={issue.records} /> : undefined,
      actions: issue.otherIds.length ? [{ label: verbs.others(issue.otherIds.length), onClick: () => void list.retryBulkIssue(issue) }] : undefined,
      onClose: () => {
        if (latest.current !== issue) return;
        toastId.current = null;
        // Closed from the keyboard inside the toast: carry on from the toolbar's
        // bulk menu (or Select once selection mode has ended), not from <body>.
        const fromToast = document.activeElement instanceof HTMLElement && document.activeElement.closest("[data-cms-toast]");
        list.dismissBulkIssue();
        if (fromToast) {
          window.setTimeout(() => {
            const target = document.querySelector<HTMLElement>('[data-toolbar-action="update-items"]') ?? document.querySelector<HTMLElement>('[data-toolbar-action="select"]');
            target?.focus();
          }, 0);
        }
      }
    };
    window.setTimeout(() => {
      // A newer issue (or none) replaced this one before the task ran.
      if (latest.current !== issue) return;
      if (toastId.current) toast.update(toastId.current, options);
      else toastId.current = toast.push(options);
    }, 0);
  }, [guard, issue, list, session, toast]);

  return null;
}

/** The records a bulk change refused, each opening the item to fix it. */
function RefusedRecords({ onOpen, records }: { onOpen: (recordId: string) => void; records: BulkIssue["records"] }) {
  return (
    <ul className="m-0 grid max-h-40 list-disc gap-1 overflow-y-auto pl-4 text-cms-muted">
      {records.map((record) => (
        <li key={record.id}>
          <button
            className={cn("rounded-cms-sm text-left font-medium text-cms-text underline decoration-cms-muted underline-offset-2 hover:decoration-cms-text", focusRing)}
            onClick={() => onOpen(record.id)}
            type="button"
          >
            “{record.title}”
          </button>
          {record.message ? ` — ${record.message}` : ""}
        </li>
      ))}
    </ul>
  );
}

const selectActiveId = (view: CollectionsView) => view.activeId;
const selectCollectionsLoading = (view: CollectionsView) => view.isLoading;

/** A collection area's panel: its collections by group, or the site's forms. */
function Sidebar({ area, forms, ...collections }: { area: CollectionArea; forms?: ManagesForms } & Omit<CollectionsSidebarProps, "area">) {
  if (area === "forms") return <FormsSidebar manages={forms} onOpen={collections.onOpen} />;
  return <CollectionsSidebar area={area} {...collections} />;
}

type CollectionsSidebarProps = {
  area: Exclude<CollectionArea, "forms">;
  menuFor?: ComponentProps<typeof CollectionSidebar>["menuFor"];
  onNew?: () => void;
  /** Also when the collection is the one already open: its records come back in place of its editor. */
  onOpen: () => void;
};

function CollectionsSidebar({ area, menuFor, onNew, onOpen }: CollectionsSidebarProps) {
  const { guard } = useNavigationGuard();
  const { collections } = useWorkspaceActions();
  const groups = areaGroups(area, useCollections(selectGroups));
  const activeId = useCollections(selectActiveId);
  const isLoading = useCollections(selectCollectionsLoading);
  return (
    <CollectionSidebar
      action={onNew ? <Tooltip content="New collection"><BareIconButton aria-label="New collection" onClick={onNew}><PlusIcon aria-hidden="true" size={14} /></BareIconButton></Tooltip> : undefined}
      activeCollectionId={activeId}
      groups={groups}
      isLoading={isLoading}
      onSelectCollection={(collectionId) => {
        guard(() => {
          onOpen();
          if (collectionId !== activeId) collections.select(collectionId);
        });
      }}
      menuFor={menuFor}
      title={area === "ecommerce" ? "Ecommerce" : "Collections"}
    />
  );
}

const selectListView = (view: RecordListView) => view;

/** What someone who sets up the site's forms can do from their list. */
type ManagesForms = {
  menuFor: (form: FormOption, defined: boolean, messages: number, spam: number) => MenuItemOption[] | undefined;
  onDefaultRecipients: () => void;
  onNew: () => void;
  onTimeZone: () => void;
};

/** Forms' panel: one row per form, with what it has received. One of them is always open. */
function FormsSidebar({ manages, onOpen }: { manages?: ManagesForms; onOpen: () => void }) {
  const { guard } = useNavigationGuard();
  const { list, session } = useWorkspaceActions();
  const selectedRecordId = useRecordSession(selectSelectedId);
  const { collection, fieldFilter, filteredRecords, isLoading, loadError, records } = useRecordList(selectListView);
  const { backend: { people }, site } = useCmsConnection();
  const [backup, setBackup] = useState(false);
  const [erasing, setErasing] = useState(false);
  const ready = collection?.id === FORM_SUBMISSIONS_ID && !isLoading;
  // Without the messages a form's counts, and what editing it would touch, are unknown.
  const counted = ready && !loadError;
  // A cancelled booking no longer counts, but it is still something the form holds.
  const counts = countByForm(records);
  const held = countByForm(records, true);
  const spam = records.filter((record) => submissionList(record) === SPAM);
  const unreadCounts = countByForm(counted ? records.filter((record) => record.values.unread === "yes") : []);
  const forms = listedForms(collection, held);
  const defined = forms.filter(({ value }) => isDefinedForm(collection, value)).length;
  const current = fieldFilter?.value;
  // A submission opened from a link or the search shows beside its own form. Without one, a form that's gone gives way to the first.
  const opened = records.find(({ id }) => id === selectedRecordId);
  const landing = !ready ? undefined : opened ? submissionList(opened) : forms.some(({ value }) => value === current) ? current : forms[0]?.value;
  useLayoutEffect(() => {
    if (landing && landing !== current) list.setFieldFilter(formFilter(landing));
  }, [current, landing, list]);
  const open = (value: string) => guard(() => {
    onOpen();
    // On wide screens the same form is also the way back to its full table.
    if (current === value && !selectedRecordId) return;
    session.select(null);
    list.setFieldFilter(formFilter(value));
  });
  const full = defined >= MAX_FORMS;
  const canBackUp = counted && canExportRecords(collection);
  const options: MenuItemOption[] = [
    ...(manages ? [
      { label: "Default email recipients…", icon: <EnvelopeSimpleIcon size={14} />, onSelect: manages.onDefaultRecipients },
      { label: "Time zone…", icon: <GlobeSimpleIcon size={14} />, onSelect: manages.onTimeZone }
    ] : []),
    ...(canBackUp ? [{ label: "Download backup…", icon: <DownloadIcon size={14} />, onSelect: () => setBackup(true) }] : []),
    // Also for sites without accounts, where People doesn't show.
    ...(collection?.submissionAccess === "manage" && people?.personDetails ? [{ label: "Delete someone’s details…", icon: <TrashIcon size={14} />, onSelect: () => setErasing(true) }] : [])
  ];
  return (
    <SitePanel.Root
      action={options.length ? <>
        {manages ? <Tooltip content={full ? `This site has the most forms allowed (${MAX_FORMS})` : "New form"}>
          <BareIconButton aria-disabled={full || undefined} aria-label="New form" onClick={() => { if (!full) manages.onNew(); }}><PlusIcon aria-hidden="true" size={14} /></BareIconButton>
        </Tooltip> : null}
        <CardMenu items={options} label="Form options" />
      </> : undefined}
      title="Form submissions"
    >
      <SitePanel.List>
        {forms.map((form) => {
          const unread = unreadCounts.get(form.value);
          const suspected = spam.filter(({ values }) => values.form === form.value).length;
          const menu = counted ? manages?.menuFor(form, isDefinedForm(collection, form.value), (held.get(form.value) ?? 0) + suspected, suspected) : undefined;
          const books = bookingForm(collection, form.value, records) !== undefined;
          const row = (
            <NavItem active={current === form.value} count={counted ? counts.get(form.value) ?? 0 : undefined} description={menu && CONTEXT_MENU_HINT} onSelect={() => open(form.value)} status={books ? <CalendarBlankIcon aria-label="Takes bookings" role="img" size={16} /> : undefined}>
              {form.label}{unread ? <span className="ml-2 rounded-cms-sm bg-cms-raised px-1 font-medium tabular-nums text-cms-text">{unread} unread</span> : null}
            </NavItem>
          );
          return menu ? <ContextMenu items={menu} key={form.value}>{row}</ContextMenu> : <Fragment key={form.value}>{row}</Fragment>;
        })}
      </SitePanel.List>
      <ConfirmDialog
        confirmLabel="Download backup"
        confirmVariant="primary"
        description="Only submissions in this view are included. Private PDF briefs are excluded and cannot be restored."
        onConfirm={() => list.exportRecords(filteredRecords, "backup")}
        onOpenChange={setBackup}
        open={backup && canBackUp}
        title={`Back up ${filteredRecords.length} ${filteredRecords.length === 1 ? "submission" : "submissions"}?`}
      />
      {erasing && people?.personDetails && people.deletePersonDetails ? (
        <DeleteDetailsDialog
          adapter={people as DeleteDetailsAdapter}
          onClose={() => setErasing(false)}
          onDeleted={() => { session.select(null); void list.refresh(); }}
          onDenied={() => { setErasing(false); void list.refresh(); }}
          site={site?.name ?? "this site"}
        />
      ) : null}
    </SitePanel.Root>
  );
}

/** The form editor for a site's form, with what the form has received. */
function OpenFormEditor({ id, ...props }: Omit<ComponentProps<typeof FormEditor>, "collection" | "messages">) {
  const { collection, records } = useRecordList(selectListView);
  const messages = useMemo(() => records.filter(({ values }) => values.form === id), [id, records]);
  return collection ? <FormEditor collection={collection} id={id} messages={messages} {...props} /> : null;
}

/** The table's title: the collection, or in Forms the form that's open. */
function listTitle(collection: CmsCollectionSummary, filter: RecordListView["fieldFilter"]): string {
  return collection.id === FORM_SUBMISSIONS_ID ? formLabel(collection, filter?.value) : collection.label;
}

const selectFiltered = (view: RecordListView) => view.filteredRecords;
const selectFieldFilter = (view: RecordListView) => view.fieldFilter;

const selectSearch = (view: RecordListView) => view.search;
const selectOpenPayment = (state: { session: { paymentId: string | null } }) => state.session.paymentId;

type OrderPaymentsProps = { payments: Pick<ReturnType<typeof useOrderPayments>, "attempts" | "more"> };

/** The payments without an order that a search leaves, as rows above the orders. */
function usePaymentRows({ attempts }: OrderPaymentsProps["payments"]): LeadingRow[] {
  const search = useRecordList(selectSearch);
  return useMemo(() => attempts.filter((attempt) => matchesPayment(attempt, search)).map(paymentRow), [attempts, search]);
}

/** What a submission's row adds in the narrow list: who came with it or, for a message, when it arrived. */
function submissionNote(record: CmsRecord, timeZone: string): string {
  const booking = bookingOf(record);
  return booking ? bookingNote(booking) : formatDayMonth(String(record.values.submittedAt || record.createdAt), timeZone);
}

/** The headings over a booking form's rows. Another order than the booking date mixes sessions up, so it has none. */
function useBookingGroups(collection: CmsCollectionSummary, compact = false): ReadonlyMap<string, RowGroup> | undefined {
  const { fieldFilter, filteredRecords, records, sort } = useRecordList(selectListView);
  const form = collection.id === FORM_SUBMISSIONS_ID ? bookingForm(collection, fieldFilter?.value, records) : undefined;
  const id = form?.id;
  const availability = form?.availability;
  return useMemo(() => {
    if (!id || sort !== DEFAULT_RECORD_SORT) return undefined;
    const groups = new Map<string, RowGroup>();
    const made = new Map<string, RowGroup>();
    for (const [recordId, { fill, key, label }] of bookingGroups(filteredRecords, bookedFor(records, id), availability)) {
      if (!made.has(key)) made.set(key, { key, label, end: fill ? <CapacityText compact={compact} fill={fill} /> : undefined });
      groups.set(recordId, made.get(key)!);
    }
    return groups;
  }, [availability, compact, filteredRecords, id, records, sort]);
}

/** The narrow title list beside an open record. */
function ListPane({ collection, payments }: { collection: CmsCollectionSummary } & OrderPaymentsProps) {
  const { guard } = useNavigationGuard();
  const { list, session } = useWorkspaceActions();
  const records = useRecordList(selectFiltered);
  const { articlePage, loadError } = useRecordList(selectListView);
  const fieldFilter = useRecordList(selectFieldFilter);
  const selectedId = useRecordSession(selectSelectedId);
  const paymentId = useWorkspaceState(selectOpenPayment);
  const leading = usePaymentRows(payments);
  const timeZone = useSiteTimeZone();
  const selectedRecordId = selectedId ?? paymentId;
  const groups = useBookingGroups(collection, true);
  if (!selectedRecordId) return null;
  return (
    <RecordListPane
      collection={collection}
      groups={groups}
      leading={leading}
      noteFor={collection.id === FORM_SUBMISSIONS_ID ? (record) => submissionNote(record, timeZone) : undefined}
      title={listTitle(collection, fieldFilter)}
      loadError={articlePage?.error ?? loadError}
      onRetry={() => (articlePage ? list.loadPage(articlePage.offset) : list.retryLoad())}
      onSelectLeading={(id) => {
        if (id !== selectedRecordId) guard(() => session.openPayment(id));
      }}
      onCreate={() => guard(() => void session.create())}
      onSelectRecord={(recordId) => {
        if (recordId !== selectedRecordId) guard(() => session.select(recordId));
      }}
      records={records}
      selectedRecordId={selectedRecordId}
    />
  );
}

/** The full table: toolbar, filters, rows, count, and the bulk confirmations. */
function RecordsView({ collection, onLayout, payments }: CollectionViewProps) {
  const { guard } = useNavigationGuard();
  const { collections, list, session } = useWorkspaceActions();
  const { articlePage, bulkIssue, fieldFilter, filteredRecords, isLoading, loadError, records, search, selectedIds, selectedRecords, selectionMode, sort, status } = useRecordList(selectListView);
  // In Forms the panel narrows the table to one form: counts are out of that form's submissions.
  const scoped = fieldFilter ? records.filter((record) => matchesField(record, fieldFilter)) : records;
  const leading = usePaymentRows(payments);
  const isForms = collection.id === FORM_SUBMISSIONS_ID;
  const formId = isForms ? fieldFilter?.value : undefined;
  const booking = isForms ? bookingForm(collection, formId, records) : undefined;
  const scopedTotal = !isForms || status === "everything" ? scoped.length : scoped.filter((record) => isCancelled(record) === (status === "cancelled")).length;
  const groups = useBookingGroups(collection);
  // Every form is a table of its own: its questions are the columns.
  const table = useMemo(() => {
    if (!isForms) return collection;
    if (formId === SPAM) return formTable(collection, spamQuestions);
    const messages = records.filter((record) => submissionList(record) === formId);
    return formTable(collection, tableQuestions(askedQuestions(collection, messages), bookingForm(collection, formId, records)), bookingForm(collection, formId, records));
  }, [collection, formId, isForms, records]);
  const rows = useMemo(() => !isForms ? filteredRecords : formId === SPAM ? filteredRecords.map((record) => spamRow(record, formLabel(collection, record.values.form))) : filteredRecords.map(formRow), [collection, filteredRecords, formId, isForms]);
  const canExport = canExportRecords(collection);
  const [pendingUnpublish, setPendingUnpublish] = useState<{ ids: string[]; selected: number; uses: ReferenceUse[]; reviewed?: typeof selectedRecords } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ ids: string[]; live: number; impact: string | null; reviewed?: typeof selectedRecords } | null>(null);
  const reviewed = articlePage ? selectedRecords : undefined;
  const review = (proceed: () => void) => list.reviewSelection(selectedRecords, proceed);
  const { data } = useCmsBackend();
  // Deleting a record others point at (an author) is announced with the count: load who points where.
  useEffect(() => {
    if (isReferencedCollection(collection.id)) void loadReferenceUses(data, collection.id);
  }, [collection.id, data]);
  const unpublishImpact = useUnpublishImpact(collection.id, pendingUnpublish?.ids ?? [], pendingUnpublish?.uses ?? []);
  const publishable = hasPublishWorkflow(collection);
  const deleteCount = pendingDelete?.ids.length ?? 0;

  // Back from a record (or after deleting one): RecordTable focuses its row, or its neighbour's,
  // so keyboard users keep their place.
  const [focusRecordId, setFocusRecordId] = useState(() => session.peekReturnFocus() ?? undefined);
  useEffect(() => {
    if (!focusRecordId) return;
    session.consumeReturnFocus();
    if (isLoading || (filteredRecords.length === 0 && leading.length === 0)) return;
    // The table (a child, so its effect ran first) has focused the row; clearing the
    // prop afterwards re-arms it for the next return.
    const frame = requestAnimationFrame(() => setFocusRecordId(undefined));
    return () => cancelAnimationFrame(frame);
  }, [filteredRecords, focusRecordId, isLoading, leading, session]);

  // Mode switches replace the control that was used: put focus where the task continues.
  const toolbarRef = useRef<HTMLElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<"rows" | "select" | "update-items" | null>(null);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const frame = requestAnimationFrame(() => {
      const toolbar = toolbarRef.current;
      const target =
        pending === "rows"
          ? viewRef.current?.querySelector<HTMLElement>('[role="grid"] [role="row"][tabindex="0"]')
          : pending === "select"
            ? toolbar?.querySelector<HTMLElement>('[data-toolbar-action="select"]')
            : (toolbar?.querySelector<HTMLElement>('button[aria-haspopup="menu"]') ?? toolbar?.querySelector<HTMLElement>('[data-toolbar-action="cancel-selection"]'));
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [selectionMode, bulkIssue]);

  return (
    <div className="flex min-h-0 flex-1 flex-col outline-none transition-opacity duration-150 ease-out starting:opacity-0" data-list-region="" ref={viewRef} tabIndex={-1}>
      <Toolbar.Root ref={toolbarRef} title={listTitle(collection, fieldFilter)}>
        {selectionMode ? (
          <>
            <Toolbar.SelectionTitle count={selectedRecords.length} />
            {!articlePage ? <Toolbar.SearchChip onClear={() => list.setSearch("")} query={search} /> : null}
            <Toolbar.Actions>
              {articlePage ? <>
                <Toolbar.Search className="max-xl:min-w-24" onChange={list.setSearch} value={search} />
                <RecordViewOptions onSortChange={list.setSort} onStatusChange={list.setStatus} publishable={publishable} sort={sort} status={status} />
              </> : null}
              {canExport && selectedRecords.length > 0 && !(articlePage && (articlePage.error || isLoading)) ? (
                <>
                  <Toolbar.ExportSelected onClick={() => list.exportRecords(selectedRecords)} />
                  {isForms && formId !== SPAM && !booking && collection.fields.some(({ key }) => key === "spam") ? <Toolbar.MarkSpam onClick={() => void list.markSelectedSpam()} /> : null}
                  {selectedRecords.every((record) => canDeleteEditorRecord(collection.id, record)) ? <Toolbar.DeleteSelected
                    onClick={() => review(() => {
                      const uses = selectedRecords.flatMap((record) => recordReferenceUses(data, collection.id, record) ?? []);
                      // A record using two of the selected items is one record that loses references.
                      const distinct = uses.filter((use, index) => uses.findIndex((other) => other.collectionId === use.collectionId && other.id === use.id) === index);
                      setPendingDelete({
                        reviewed,
                        ids: selectedRecords.map((record) => record.id),
                        live: selectedRecords.filter((record) => Boolean(record.liveValues)).length,
                        impact: describeDeleteImpact(collection.id, distinct)
                      });
                    })}
                  /> : null}
                  {publishable ? (
                    <Toolbar.UpdateItems
                      options={[
                        { disabled: !selectedRecords.some((record) => record.publishStatus !== "queued_to_publish"), label: "Queue to publish", onSelect: () => void list.updateStatus("queued_to_publish") },
                        { label: "Move to draft", onSelect: () => void list.updateStatus("draft") },
                        {
                          disabled: !selectedRecords.some((record) => Boolean(record.liveValues)),
                          label: "Unpublish",
                          // Only live items change; the dialog says how many.
                          onSelect: () => review(() => {
                            const liveRecords = selectedRecords.filter((record) => Boolean(record.liveValues));
                            const uses = liveRecords.flatMap((record) => recordReferenceUses(data, collection.id, record) ?? []);
                            const distinct = uses.filter((use, index) => uses.findIndex((other) => other.collectionId === use.collectionId && other.id === use.id) === index);
                            setPendingUnpublish({
                              reviewed,
                              ids: liveRecords.map((record) => record.id),
                              selected: selectedRecords.length,
                              uses: distinct
                            });
                          })
                        }
                      ]}
                    />
                  ) : null}
                  <Toolbar.Separator />
                </>
              ) : null}
              <Toolbar.CancelSelection
                onClick={() => {
                  pendingFocus.current = "select";
                  list.toggleSelectionMode();
                }}
              />
            </Toolbar.Actions>
          </>
        ) : (
          <>
            <Toolbar.Title />
            <Toolbar.BrowseActions
              // Importing creates new records, so it follows the same permission as New ….
              create={canCreate(collection) ? { label: singularize(collection.label), onClick: () => guard(() => void session.create()) } : null}
              onExport={canExport && !loadError ? () => list.exportRecords(filteredRecords) : undefined}
              onImport={!loadError && (canCreate(collection) || (collection.importable && isForms && canExport && !booking && formId !== SPAM)) ? () => list.setImportOpen(true) : null}
              onSearch={list.setSearch}
              onSelect={canExport && !loadError ? () => {
                pendingFocus.current = "rows";
                list.toggleSelectionMode();
              } : undefined}
              search={search}
              searchPlaceholder={isForms ? "Search submissions…" : undefined}
              end={booking ? <BookingLayoutControl onChange={onLayout} value="table" /> : undefined}
            >
              {booking ? <BookingViewOptions onSortChange={list.setSort} onStatusChange={list.setStatus} sort={sort} status={status} />
                : <RecordViewOptions onSortChange={list.setSort} onStatusChange={list.setStatus} publishable={publishable} sort={sort} status={status} />}
              {isForms && collection.submissionAccess === "manage" && collection.formBuilder && fieldFilter?.value === collection.formBuilder ? (
                <LazyArea className="fixed inset-x-4 bottom-4 z-60 mx-auto max-w-md rounded-cms border border-cms-line-strong bg-cms-surface p-4" fallback={null} onClose={() => {}}><FormBuilder id={collection.formBuilder} /></LazyArea>
              ) : null}
            </Toolbar.BrowseActions>
          </>
        )}
      </Toolbar.Root>
      {/* The footer shows the count; this keeps search and filter results announced without repeating it on screen. */}
      {!articlePage && !isLoading && !loadError ? <RecordResultCount className="sr-only" count={filteredRecords.length} noun={isForms ? "submission" : undefined} total={scopedTotal} /> : null}
      {/* Another collection or form is another table: nothing it held is carried over. */}
      <RecordTable
        key={`${collection.id}:${fieldFilter?.value ?? ""}`}
        collection={table}
        columnsId={isForms ? `${collection.id}:${formId ?? ""}` : undefined}
        groups={groups}
        page={articlePage && { ...articlePage, load: list.loadPage }}
        empty={
          isForms
            ? { icon: <EnvelopeSimpleIcon aria-hidden="true" size={16} />, title: booking ? "No bookings yet" : "No submissions yet", description: booking ? "Bookings show up here." : "Messages sent through this form show up here." }
            : undefined
        }
        focusRecordId={focusRecordId}
        hasSearch={search.trim().length > 0 || status !== "all"}
        isLoading={isLoading}
        leading={leading}
        loadError={loadError}
        onResetView={list.resetView}
        onRetry={list.retryLoad}
        onSelectLeading={(id) => guard(() => session.openPayment(id))}
        onSelectRecord={(recordId) => guard(() => session.select(recordId))}
        onToggleSelectAll={list.toggleSelectAll}
        onToggleSelected={list.toggleSelected}
        records={rows}
        selectedIds={selectedIds}
        selectionMode={selectionMode}
      />
      {!articlePage ? <footer className="flex h-7 shrink-0 items-center border-t border-cms-line px-3 text-ui tabular-nums text-cms-subtle">
        {isLoading || loadError ? null : recordCountLabel(collection, filteredRecords.length, scopedTotal)}
        {payments.more ? ` · Showing the first ${payments.attempts.length} payments without an order` : null}
      </footer> : null}

      <ConfirmDialog
        confirmLabel="Unpublish"
        description={unpublishDescription(pendingUnpublish && { ...pendingUnpublish, impact: unpublishImpact })}
        onConfirm={() => {
          if (pendingUnpublish?.ids.length && pendingUnpublish.reviewed === reviewed) void list.updateStatus("not_published", pendingUnpublish.ids);
        }}
        onOpenChange={(open) => {
          if (!open) setPendingUnpublish(null);
        }}
        open={pendingUnpublish !== null && pendingUnpublish.reviewed === reviewed}
        title={`Unpublish ${pendingUnpublish?.ids.length ?? 0} live item${pendingUnpublish?.ids.length === 1 ? "" : "s"}?`}
      />
      {canExport && pendingDelete && pendingDelete.reviewed === reviewed ? <DeleteRecordsDialog
        collectionId={collection.id}
        ids={pendingDelete.ids}
        description={deleteDescription(pendingDelete)}
        onDelete={(groups) => review(() => {
          pendingFocus.current = "select";
          void list.deleteRecords(pendingDelete.ids, groups);
        })}
        onOpen={(use) => guard(() => {
          collections.select(use.collectionId);
          session.select(use.id, use.field);
        })}
        onClose={() => setPendingDelete(null)}
        title={`Delete ${deleteCount} ${recordNoun(collection, deleteCount)}?`}
      /> : null}
    </div>
  );
}

const selectImportOpen = (view: RecordListView) => view.isImportOpen;

type CollectionViewProps = OrderPaymentsProps & {
  collection: CmsCollectionSummary;
  /** How a booking form shows. */
  layout: BookingLayout;
  onLayout: (layout: BookingLayout) => void;
};

/** The collection's table, a booking form's calendar, or the import screen in their place while an import is open. */
function CollectionView(props: CollectionViewProps) {
  const { collection, layout, onLayout } = props;
  const { list } = useWorkspaceActions();
  const importing = useRecordList(selectImportOpen);
  const fieldFilter = useRecordList(selectFieldFilter);
  const { isLoading, loadError, records } = useRecordList(selectListView);
  const booking = collection.id === FORM_SUBMISSIONS_ID && layout === "calendar" ? bookingForm(collection, fieldFilter?.value, records) : undefined;
  if (!importing && booking) return (
    <LazyArea fallback={<div className="flex-1" />} resetKey={booking.id}>
      <BookingsView
        canManage={collection.submissionAccess === "manage"}
        collection={collection}
        form={booking}
        isLoading={isLoading}
        key={booking.id}
        loadError={loadError}
        onLayout={onLayout}
        onRetry={list.retryLoad}
        records={records}
        title={formLabel(collection, booking.id)}
      />
    </LazyArea>
  );
  if (!importing) return <RecordsView {...props} />;
  const form = collection.id === FORM_SUBMISSIONS_ID && fieldFilter ? { value: fieldFilter.value, label: formLabel(collection, fieldFilter.value) } : undefined;
  return (
    <LazyArea fallback={<div className="flex-1" />} onClose={() => list.setImportOpen(false)}>
      <CollectionImport collection={collection} form={form} importRecords={list.importRecords} key={collection.id} onClose={() => list.setImportOpen(false)} />
    </LazyArea>
  );
}

function unpublishDescription(pending: { ids: string[]; selected: number; impact: string | null } | null) {
  if (!pending) return "";
  const live = pending.ids.length;
  const scope = live < pending.selected ? `${live} of the ${pending.selected} selected ${live === 1 ? "is" : "are"} live. Only ${live === 1 ? "that one changes" : "those change"}. ` : "";
  const impact = pending.impact ? `${pending.impact} ` : "";
  return `${scope}${impact}${live === 1 ? "It comes" : "They come"} off the website at the next rebuild. The content stays here as ${live === 1 ? "an unpublished item" : "unpublished items"}.`;
}

function deleteDescription(pending: { ids: string[]; live: number; impact: string | null } | null) {
  if (!pending) return "";
  const { ids, live, impact } = pending;
  const prefix = impact ? `${impact} ` : "";
  if (live === 0) return `${prefix}This cannot be undone.`;
  const who = ids.length === 1 ? "This item is" : live === ids.length ? `All ${ids.length} are` : `${live} of the ${ids.length} selected are`;
  return `${prefix}${who} live on the site. Deleting removes ${ids.length === 1 ? "it" : "them"} from the site at the next rebuild. To keep ${ids.length === 1 ? "the item" : "items"} but take ${ids.length === 1 ? "it" : "them"} off the site, Unpublish instead. This cannot be undone.`;
}

const bulkVerbs: Record<BulkIssue["status"], { cant: string; others: (count: number) => string }> = {
  queued_to_publish: { cant: "Can't queue", others: (count) => `Queue the ${count} other${count === 1 ? "" : "s"}` },
  draft: { cant: "Can't move to draft", others: (count) => `Move the ${count} other${count === 1 ? "" : "s"} to draft` },
  not_published: { cant: "Can't unpublish", others: (count) => `Unpublish the ${count} other${count === 1 ? "" : "s"}` }
};

