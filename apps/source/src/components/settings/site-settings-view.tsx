import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { WarningIcon } from "@phosphor-icons/react";
import { SchemaMarkupField } from "./page-settings/fields";
import { useCmsConnection, useSiteAdministration, useSiteTimeZone } from "../../cms/backend-context";
import type { CmsField, ImageField } from "../../cms/types";
import { parseSchemaMarkup, TRANSLATIONS } from "../../cms/types";
import { checkAnalyticsId, isAnalyticsProvider, validateFieldValue } from "@three-acts/authoring/cms";
import { discardPageCopy } from "../../lib/discard-copy";
import { formatDateTime } from "../../lib/format";
import { zoneName } from "../../lib/time-zone";
import { fieldIn, languageName, rulesFor, siteLanguages } from "../../lib/languages";
import { searchWarning } from "../../lib/search-warning";
import { isUnsaved, unsavedRecord } from "../../lib/unsaved-record";
import { useLiveChanges } from "../../hooks/use-live-changes";
import { useSettingsRecord } from "../../hooks/use-settings-record";
import { SettingsHeader } from "../editor/settings-header";
import { Button, ConfirmDialog, focusRing, NavItem, ScrollArea, Skeleton, StatusBadge, Tooltip } from "../atoms";
import { EditorSection, FieldControl } from "../editor";
import { fieldFocusTarget } from "../editor/field-focus";
import { LanguageField } from "../editor/language-field";
import { Fact, FactList } from "./fact-list";
import * as SitePanel from "../site/site-panel";
import { SETTINGS_SECTIONS, settingsSectionFromHash, type SettingsSection } from "../site/site-areas";
import { RecordedEvents, ReportConnection } from "./analytics-settings";
import { ConfigPage } from "./config-page";
import { FaviconPicker } from "./favicon-picker";
import type { SettingsViewProps } from "./index";
import { PublishedVersions } from "./published-versions";
import { PublishingSettings } from "./publishing-settings";
import { RedirectSettingsView } from "./redirect-settings-view";
import { SettingsLoadState, SettingsShell } from "./settings-shell";
import { usageFacts } from "../../lib/usage";
import { WebsiteMembers } from "./website-members";
import { SiteActivity } from "./site-activity";
import { LanguageControl } from "./language-control";
import { LanguageRulesControl } from "./language-rules-control";
import TimeZoneDialog from "../site-content/time-zone-dialog";
import { LiveValues } from "./live-values";
import { useSiteServices } from "../../hooks/use-site-services";
import { useSiteUsage } from "../../hooks/use-site-usage";

type FieldGroup = { title: string; keys: string[] };

/**
 * The site-settings record, split over pages that share one draft and one
 * Save. Unknown keys are skipped; fields no group lists land in General's "Other".
 */
const RECORD_PAGES = {
  general: [
    { title: "General", keys: ["siteName"] },
    { title: "Brand", keys: ["favicon"] }
  ],
  languages: [
    { title: "Languages", keys: ["locale", "languages"] },
    { title: "Visitors", keys: ["languageRules", "languagePicker"] }
  ],
  analytics: [
    { title: "Analytics & consent", keys: ["analyticsProvider", "analyticsId", "analyticsTracking"] },
    { title: "Search engines", keys: ["defaultMetaDescription", "allowIndexing", "allowStagingIndexing"] },
    { title: "AI crawlers & discovery", keys: ["blockAiSearch", "blockAiTraining", "hideLlmsTxt"] },
    { title: "Social", keys: ["defaultOgImage", "twitterHandle"] }
  ]
} satisfies Partial<Record<SettingsSection, FieldGroup[]>>;
type RecordPage = keyof typeof RECORD_PAGES;

const SCHEMA_KEY = "schemaMarkup";
const HIDDEN_KEYS = new Set(["titleTemplate", TRANSLATIONS]);
const ANALYTICS_KEYS = { provider: "analyticsProvider", id: "analyticsId", tracking: "analyticsTracking" } as const;
const ignoreDirtyChange = () => {};

/** The ID field's words follow the provider: each names it differently. */
const ANALYTICS_ID_COPY: Record<string, { label: string; helpText: string; noun: string }> = {
  ga4: { label: "Measurement ID", helpText: "From the GA4 data stream, e.g. G-XXXXXXXXXX.", noun: "Measurement ID" },
  gtm: { label: "Container ID", helpText: "From Google Tag Manager, e.g. GTM-XXXXXXX. The container decides where each event goes, and it can run any script on the website, so only a site administrator can set it.", noun: "container ID" },
  plausible: { label: "Site domain", helpText: "The domain the site is added under in Plausible, e.g. example.com.", noun: "site domain" },
  fathom: { label: "Site ID", helpText: "For a custom site with a Fathom integration. The standard template supports Plausible and Google Analytics.", noun: "site ID" }
};

const TRACKING_HELP: Record<string, string> = {
  ask: "Nothing is recorded until a visitor agrees. Visitors in the EU and UK usually have to be asked.",
  always: "Recording starts straight away, and visitors can opt out in the footer. Check that the law allows this where your visitors are.",
  off: "Nothing is recorded, so reports stay empty."
};

const isRecordPage = (section: SettingsSection): section is RecordPage => Object.hasOwn(RECORD_PAGES, section);

/** Keeps the section in the address (`#settings/publishing`) without adding history entries. */
function showSection(section: SettingsSection) {
  const hash = section === "general" ? "#settings" : `#settings/${section}`;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + hash);
}

type Props = SettingsViewProps & {
  analyticsEnabled?: boolean;
  initialRedirectId?: string;
  /** The whole site went back to an earlier version. */
  onRestored: () => void;
  /** The section now shown. */
  onSectionChange: (section: SettingsSection) => void;
  /** Bookings in the open collections follow the new time zone. */
  onTimeZoneChanged: () => void;
  /** Whether the site has a shop, and so shop settings. */
  sells: boolean;
};

export function SiteSettingsView({
  analyticsEnabled = true,
  collection,
  initialRecordId,
  initialRedirectId,
  onDirtyChange,
  onRestored,
  onSaved,
  onSectionChange,
  onSelectionChange,
  onTimeZoneChanged,
  redirectCollection,
  sells
}: Props) {
  const { backend: { data, name }, apiFetch, capabilities, site, workspace } = useCmsConnection();
  const siteName = site?.name;
  const administration = useSiteAdministration();
  const timeZone = useSiteTimeZone();
  const [choosingZone, setChoosingZone] = useState(false);
  const usage = useSiteUsage(administration?.manageSite ? administration.content.usage : undefined);
  const settingsRecord = useSettingsRecord({ collection, onDirtyChange: ignoreDirtyChange, onSaved });
  const { draft, isDirty, isSaving, language, lastSaved, load, own, receive, save, stored, updateValue, uploadAsset, uploadGallery, uploadGalleryItem, uploadingField } = settingsRecord;
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [redirectId, setRedirectId] = useState(initialRedirectId);
  const [activeSection, setActiveSection] = useState<SettingsSection>(() => {
    if (initialRedirectId && redirectCollection) return "redirects";
    if (initialRecordId) return "general";
    return settingsSectionFromHash(window.location.hash);
  });
  const [nestedDirty, setNestedDirty] = useState(false);
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(null);
  // Each provider's ID while the provider is switched, so a GA4 ID never ends up under Plausible.
  const idByProvider = useRef<Record<string, string>>({});

  useEffect(() => {
    if (lastSaved && !isUnsaved(lastSaved)) onSelectionChange?.({ area: "settings", id: lastSaved.id });
    return () => onSelectionChange?.();
  }, [lastSaved, onSelectionChange]);

  // General's hook remains mounted while another section is visible. Aggregate
  // its draft with the nested editor instead of letting two hooks overwrite the
  // workspace guard's one dirty flag.
  useEffect(() => onDirtyChange(isDirty || nestedDirty), [isDirty, nestedDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const manageSite = administration?.manageSite ?? false;
  const { services, failed, retry } = useSiteServices(manageSite && name === "rest" ? apiFetch : undefined);
  // The sender uses the agency's email account, and the reports its Google account, so only the agency sets them.
  // A shop's own administrators choose what a sale sends.
  const managesAgencySettings = Boolean(administration && capabilities?.delete);
  const isService = activeSection === "members" || activeSection === "activity" || activeSection === "live";
  const available: Record<SettingsSection, boolean> = {
    members: services?.members === true,
    activity: services?.activity === true,
    live: services?.live === true,
    general: true,
    languages: true,
    publishing: true,
    analytics: true,
    redirects: Boolean(redirectCollection),
    shop: manageSite && sells,
    emails: managesAgencySettings || (manageSite && sells),
    history: manageSite
  };
  // Preserve direct links while the server checks which tools this site uses.
  const section = available[activeSection] || (isService && !services) ? activeSection : "general";
  useEffect(() => {
    showSection(section);
    onSectionChange(section);
  }, [onSectionChange, section]);

  // Read when a restore finishes, since someone may have started editing meanwhile.
  const settingsDirty = useRef(isDirty);
  useEffect(() => { settingsDirty.current = isDirty; }, [isDirty]);
  function handleRestored() {
    onRestored();
    // General still holds the values from before, and saving those would conflict.
    if (!settingsDirty.current) reload();
  }
  function reload() {
    setLoadState("loading");
    setAttempt((count) => count + 1);
  }

  // General, Languages and Analytics & SEO edit one draft, so moving between them keeps it;
  // leaving that draft (or another page's own) asks first.
  const keepsDraft = (next: SettingsSection) => isRecordPage(section) && isRecordPage(next);
  function handleSectionChange(next: SettingsSection) {
    if (next === section) return;
    // Returning to Redirects from the sidebar should show the list.
    setRedirectId(undefined);
    if ((isDirty && !keepsDraft(next)) || nestedDirty) {
      setPendingSection(next);
    } else {
      setActiveSection(next);
    }
  }

  const layoutProps = {
    activeSection: section,
    retryDiscovery: failed && !isService ? retry : undefined,
    available,
    onSectionChange: handleSectionChange,
    navigationGuard: (
      <ConfirmDialog
        {...discardPageCopy}
        onConfirm={() => {
          setNestedDirty(false);
          if (!pendingSection) return;
          if (!keepsDraft(pendingSection)) load(lastSaved);
          setActiveSection(pendingSection);
        }}
        onOpenChange={(open) => {
          if (!open) setPendingSection(null);
        }}
        open={pendingSection !== null}
      />
    )
  };

  // A singleton: whatever the collection holds first is the site's settings. A
  // site without any opens on the defaults, and its first save stores them.
  useEffect(() => {
    let isMounted = true;

    const read = initialRecordId
      ? data.getRecord(collection.id, initialRecordId)
      : data.listRecords(collection.id, { limit: 1 }).then(({ records }) => records[0] ?? null);
    read
      .then((record) => {
        if (!isMounted) return;
        load(record ?? unsavedRecord(collection, siteName ? { siteName } : {}));
        setLoadState("ready");
      })
      .catch(() => {
        if (isMounted) setLoadState("failed");
      });

    return () => {
      isMounted = false;
    };
    // The collection's summary refreshes after a save. Only another collection is another record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, collection.id, data, initialRecordId, load]);

  useLiveChanges(loadState === "ready" ? collection.id : undefined, async () => {
    if (isSaving) return false;
    const { records: [record] } = await data.listRecords(collection.id, { limit: 1 });
    if (!record) return true;
    // The first settings were saved elsewhere. With edits here, saving asks which ones to keep.
    if (lastSaved && isUnsaved(lastSaved)) {
      if (!settingsDirty.current) load(record);
    } else if (!receive(record)) return false;
    if (record.modifiedAt !== lastSaved?.modifiedAt) onSaved();
    return true;
  });

  if (section === "members" || section === "activity" || section === "live") {
    const title = SETTINGS_SECTIONS.find(item => item.id === section)!.label;
    return (
      <SiteSettingsLayout {...layoutProps}>
        <SettingsShell key={JSON.stringify([workspace?.key, site?.slug, section])} title={title}>
          {!services ? <SettingsLoadState failed={Boolean(failed)} name={title} onRetry={retry} />
            : section === "members" ? <WebsiteMembers /> : section === "live" ? <LiveValues /> : <SiteActivity />}
        </SettingsShell>
      </SiteSettingsLayout>
    );
  }

  if (section === "redirects" && redirectCollection) {
    return (
      <SiteSettingsLayout {...layoutProps}>
        <RedirectSettingsView collection={redirectCollection} initialRecordId={redirectId} onDirtyChange={setNestedDirty} onSaved={onSaved} />
      </SiteSettingsLayout>
    );
  }

  if (section === "publishing") {
    return (
      <SiteSettingsLayout {...layoutProps}>
        <PublishingSettings />
      </SiteSettingsLayout>
    );
  }

  if (section === "shop" || section === "emails") {
    return (
      <SiteSettingsLayout {...layoutProps}>
        <ConfigPage
          key={section} onDirtyChange={setNestedDirty} page={section}
          siteName={String((lastSaved?.liveValues ?? lastSaved?.values)?.siteName || siteName || "Your shop")}
        />
      </SiteSettingsLayout>
    );
  }

  if (section === "history" && administration) {
    return (
      <SiteSettingsLayout {...layoutProps}>
        <SettingsShell title="Published versions"><PublishedVersions loadMembers={administration.members} onRestored={handleRestored} /></SettingsShell>
      </SiteSettingsLayout>
    );
  }

  const pageTitle = SETTINGS_SECTIONS.find(({ id }) => id === section)?.label ?? collection.label;

  if (loadState !== "ready" || !draft) {
    return (
      <SiteSettingsLayout {...layoutProps}>
        <SettingsShell title={pageTitle}>
          <SettingsLoadState failed={loadState === "failed"} name="Site settings" onRetry={reload} />
        </SettingsShell>
      </SiteSettingsLayout>
    );
  }

  const fieldsByKey = new Map(collection.fields.map((field) => [field.key, field] as const));
  const languageErrors = new Map<string, string>();
  for (const key of ["locale", "languages", "languageRules"]) {
    const field = fieldsByKey.get(key);
    if (!field) continue;
    try {
      validateFieldValue(field, draft.values[key], false);
    } catch (error) {
      languageErrors.set(key, error instanceof Error ? error.message : "Check this language code.");
    }
  }
  const page = isRecordPage(section) ? section : "general";
  const { original: originalLanguage, others: otherLanguages } = siteLanguages(draft.values);
  const groupedKeys = new Set([...Object.values(RECORD_PAGES).flat().flatMap((group) => group.keys), SCHEMA_KEY, ...HIDDEN_KEYS]);
  const otherFields = page === "general" ? collection.fields.filter((field) => !groupedKeys.has(field.key)) : [];
  const schemaField = page === "analytics" ? fieldsByKey.get(SCHEMA_KEY) : undefined;
  const schemaText = String(draft.values[SCHEMA_KEY] ?? "");
  const schemaResult = parseSchemaMarkup(schemaText);
  const provider = String(draft.values[ANALYTICS_KEYS.provider] ?? "none") || "none";
  const analyticsIdCopy = analyticsEnabled && isAnalyticsProvider(provider) ? ANALYTICS_ID_COPY[provider] : undefined;
  /** Only Google Analytics has reports here, also when Tag Manager sends to it. They can be connected before a provider is chosen. */
  const reportsHere = analyticsEnabled && (provider === "ga4" || provider === "gtm" || provider === "none");
  const analyticsId =
    analyticsIdCopy && isAnalyticsProvider(provider) && fieldsByKey.has(ANALYTICS_KEYS.id)
      ? checkAnalyticsId(provider, String(draft.values[ANALYTICS_KEYS.id] ?? ""))
      : null;

  /** The field as this page shows it: the analytics ID renamed for its provider, and hidden (with consent) when there's no provider. */
  function presentedField(field: CmsField): CmsField | null {
    if (!analyticsEnabled && field.key === ANALYTICS_KEYS.provider) return null;
    if (field.key === ANALYTICS_KEYS.id || field.key === ANALYTICS_KEYS.tracking) {
      if (!analyticsIdCopy) return null;
      return field.key === ANALYTICS_KEYS.id
        ? { ...field, label: analyticsIdCopy.label, helpText: analyticsIdCopy.helpText, required: true }
        : { ...field, helpText: TRACKING_HELP[String(draft?.values[field.key] || "ask")] };
    }
    if (field.key === "locale") {
      return { ...field, helpText: "The language your content is written in. It also sets how dates and prices appear." };
    }
    if (field.key === "languages") {
      return { ...field, helpText: "Each one gets its own web addresses, such as /fr/about. After saving, choose it at the top of the screen to translate. If you remove one, its translations are kept." };
    }
    if (field.key === "languageRules" || field.key === "languagePicker") {
      if (!otherLanguages.length) return null;
      if (field.key === "languageRules") {
        return { ...field, helpText: `On a first visit, the website opens in the language that suits the visitor. Everyone else sees ${languageName(originalLanguage, [originalLanguage, ...otherLanguages])}. A link to a page in one language always opens in that language.` };
      }
    }
    if (field.key === "allowIndexing") {
      return { ...field, label: "Show the live site in search engines", helpText: "On by default. Google and other search engines can list your pages." };
    }
    if (field.key === "allowStagingIndexing") {
      return { ...field, label: "Show the staging site in search engines", helpText: "Off by default, so a test copy never competes with your live site in search results." };
    }
    return field;
  }

  const warning = searchWarning(draft);

  function updateField(key: string, value: Parameters<typeof updateValue>[1]) {
    if (key === ANALYTICS_KEYS.provider && draft && value !== provider) {
      idByProvider.current[provider] = String(draft.values[ANALYTICS_KEYS.id] ?? "");
      updateValue(ANALYTICS_KEYS.id, idByProvider.current[String(value)] ?? "");
    }
    if (key === "languages" && draft) {
      updateValue("languageRules", rulesFor(draft.values.languageRules, siteLanguages({ ...draft.values, languages: value }).others));
    }
    updateValue(key, value);
  }

  const framed = (field: CmsField, control: ReactNode) => (language
    ? <LanguageField editable field={field} key={`${language}:${field.key}`} onChange={(value) => updateField(field.key, value)} original={stored?.values[field.key]} own={own?.values[field.key]}>{control}</LanguageField>
    : control);

  function renderField(definition: CmsField) {
    const field = fieldIn(definition, language);
    // `draft` is non-null past the early returns above; re-narrow for the closure.
    if (!draft) {
      return null;
    }

    if (field.type === "image" && field.key === "favicon") {
      return (
        <FaviconPicker
          field={field}
          key={field.key}
          onUpload={(file) => void uploadAsset(field as ImageField, file)}
          uploading={uploadingField === field.key}
          value={draft.values[field.key]}
        />
      );
    }

    const control = "format" in field && (field.format === "locale" || field.format === "locale-list") ? (
      <LanguageControl
        error={languageErrors.get(field.key)}
        field={field}
        onChange={(value) => updateField(field.key, value)}
        taken={draft.values[field.format === "locale" ? "languages" : "locale"]}
        value={draft.values[field.key]}
      />
    ) : "format" in field && field.format === "language-rules" ? (
      <LanguageRulesControl
        error={languageErrors.get(field.key)}
        field={field}
        languages={otherLanguages}
        onChange={(value) => updateField(field.key, value)}
        picker={draft.values.languagePicker === true}
        value={draft.values[field.key]}
      />
    ) : (
      <FieldControl
        error={languageErrors.get(field.key)}
        field={field}
        label={field.key === "allowIndexing" && warning ? <>{field.label}<SearchWarning text={warning} /></> : undefined}
        onAssetUpload={uploadAsset}
        onGalleryItemUpload={uploadGalleryItem}
        onGalleryUpload={uploadGallery}
        onUpdateValue={updateField}
        liveValue={draft.liveValues ? draft.liveValues[field.key] : undefined}
        recordId={draft.id}
        uploadingField={uploadingField}
        value={field.key === ANALYTICS_KEYS.tracking ? draft.values[field.key] || "ask" : draft.values[field.key]}
      />
    );
    return (
      // The wrapper lets a blocked save find the field; it takes over the field's spacing (the field is its last child).
      <div className="mb-4 last:mb-0" data-settings-field={field.key} key={field.key}>
        {field.key === "allowIndexing" ? <p className="sr-only" role="status">{warning}</p> : null}
        {framed(field, control)}
      </div>
    );
  }

  // The API rejects invalid JSON-LD on every save, so block it here: the
  // header names the reason, and Save / Queue / ⌘S take the editor to the field
  // (on Analytics & SEO, where it lives). A provider with no ID is blocked the same way.
  const showField = (section: RecordPage, key: string) => () => {
    setActiveSection(section);
    // After the switch renders the field.
    window.setTimeout(() => {
      const root = document.querySelector<HTMLElement>(`[data-settings-field="${key}"]`);
      // Some fields hold several, such as the rules of each language: the invalid one is meant.
      const target = root && fieldFocusTarget(root.querySelector<HTMLElement>("[data-invalid]") ?? root);
      target?.scrollIntoView({ block: "center" });
      target?.focus({ preventScroll: true });
    }, 0);
  };
  const [languageIssue] = languageErrors;
  const saveBlock = languageIssue
    ? { title: "Check language settings", reason: languageIssue[1], show: showField("languages", languageIssue[0]) }
    : !schemaResult.ok
    ? {
        reason: "Fix the structured data before saving: it must be valid JSON-LD.",
        show: showField("analytics", SCHEMA_KEY)
      }
    : analyticsId && analyticsIdCopy && !analyticsId.id
      ? {
          title: analyticsId.problem ? `Check the ${analyticsIdCopy.noun}` : `Add the ${analyticsIdCopy.noun}`,
          reason: analyticsId.problem ?? `Analytics needs the ${analyticsIdCopy.noun} to send page views. Add it, or set Provider to None.`,
          show: showField("analytics", ANALYTICS_KEYS.id)
        }
      : null;

  return (
    <SiteSettingsLayout {...layoutProps}>
    <SettingsShell
      // Save stores a draft; publishing is the explicit Queue to publish action (never a side effect of Save).
      // ⌘S / Ctrl+S is handled by the header actions, from anywhere on the screen.
      header={
        <SettingsHeader
          editor={{ blocked: saveBlock, collection, onSave: (status) => save(status), settings: settingsRecord }}
          title={pageTitle}
        />
      }
      title={pageTitle}
    >
      <ScrollArea className="min-h-0 flex-1" viewportClassName="[overflow-anchor:none]">
        {/* Same readable column as the record editor (RecordEditorLayout.Body). */}
        <div className="w-full">
          {RECORD_PAGES[page].map((section, index) => {
            const fields = section.keys.flatMap((key) => {
              const field = fieldsByKey.get(key);
              const shown = field ? presentedField(field) : null;
              return shown ? [shown] : [];
            });

            return fields.length > 0 ? (
              <Fragment key={section.title}>
                <EditorSection title={section.title}>{fields.map(renderField)}</EditorSection>
                {page === "analytics" && index === 0 ? (
                  <>
                    {analyticsIdCopy ? <RecordedEvents /> : null}
                    {reportsHere && managesAgencySettings ? <ReportConnection onDirtyChange={setNestedDirty} /> : null}
                  </>
                ) : null}
              </Fragment>
            ) : null;
          })}

          {schemaField ? (
            <EditorSection title="Structured data">
              <div data-settings-field={SCHEMA_KEY}>
                {framed(schemaField, <SchemaMarkupField
                  description={schemaField.helpText}
                  label={schemaField.label}
                  onChange={value => updateValue(SCHEMA_KEY, value)}
                  required={schemaField.required}
                  value={schemaText}
                />)}
              </div>
            </EditorSection>
          ) : null}

          {otherFields.length > 0 ? <EditorSection title="Other">{otherFields.map(renderField)}</EditorSection> : null}

          {page === "general" && administration && manageSite ? (
            <EditorSection title="Time zone">
              <FactList>
                <Fact label="Website time zone">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="min-w-0 truncate">{zoneName(timeZone)}</span>
                    <Button aria-label="Change the time zone" onClick={() => setChoosingZone(true)}>Change…</Button>
                  </span>
                </Fact>
              </FactList>
              <p className="m-0 mt-4 text-ui text-cms-subtle">Dates you enter appear on the website in this time zone. Bookings use it too.</p>
              {choosingZone ? <TimeZoneDialog content={administration.content} onChanged={onTimeZoneChanged} onClose={() => setChoosingZone(false)} /> : null}
            </EditorSection>
          ) : null}

          {page === "general" && manageSite ? (
            <EditorSection title="Usage">
              <FactList>
                {usageFacts(usage.value).map(({ label, value }) => (
                  <Fact key={label} label={label}>
                    {usage.loading ? <Skeleton className="h-2.5 w-15" /> : value ? <span className="tabular-nums">{value}</span> : <span className="text-cms-muted">Not available</span>}
                  </Fact>
                ))}
              </FactList>
              <p className="m-0 mt-4 text-ui text-cms-subtle">Content size counts text and settings, not images or files.</p>
            </EditorSection>
          ) : null}

          <EditorSection className="last:border-b" title="Item details">
            <FactList>
              <Fact label="Publish status">
                <StatusBadge live={Boolean(draft.liveValues)} status={draft.publishStatus} />
              </Fact>
              <Fact label="Modified">
                {isUnsaved(draft) ? "Not saved yet. These are the defaults." : <span className="tabular-nums">{formatDateTime(draft.modifiedAt)}</span>}
              </Fact>
            </FactList>
          </EditorSection>
        </div>
      </ScrollArea>
    </SettingsShell>
    </SiteSettingsLayout>
  );
}

function SiteSettingsLayout({
  activeSection,
  available,
  children,
  navigationGuard,
  retryDiscovery,
  onSectionChange
}: {
  activeSection: SettingsSection;
  available: Record<SettingsSection, boolean>;
  children: ReactNode;
  navigationGuard: ReactNode;
  retryDiscovery?: () => void;
  onSectionChange: (section: SettingsSection) => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <SitePanel.Root label="Settings sections" title="Settings">
        <SitePanel.List>
          {SETTINGS_SECTIONS.filter(({ id }) => available[id]).map(({ id, label }) => (
            <NavItem active={activeSection === id} key={id} onSelect={() => onSectionChange(id)}>{label}</NavItem>
          ))}
        </SitePanel.List>
        {retryDiscovery ? (
          <SitePanel.Group>
            <SitePanel.Message>Some settings couldn’t be loaded.</SitePanel.Message>
            <Button onClick={retryDiscovery} variant="ghost">Try again</Button>
          </SitePanel.Group>
        ) : null}
      </SitePanel.Root>
      {children}
      {navigationGuard}
    </div>
  );
}

/** Beside the switch's name: what hiding the live site from search means. A button inside a label doesn't toggle its switch. */
function SearchWarning({ text }: { text: string }) {
  return (
    <Tooltip content={text} side="top">
      <button aria-label={text} className={`ml-0.5 grid rounded-cms-sm text-cms-draft ${focusRing}`} type="button">
        <WarningIcon aria-hidden="true" size={16} weight="duotone" />
      </button>
    </Tooltip>
  );
}
