import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowSquareOutIcon, PlusIcon, UploadIcon } from "@phosphor-icons/react";
import { useClientSiteOrigin } from "../../cms/backend-context";
import type { AwayRedirect, CmsField, CmsRecord, CmsRecordValue, ImageField, RequestedStatus } from "../../cms/types";
import { isOnSite, parseSchemaMarkup, shownStatus } from "../../cms/types";
import { canCreate, isEditable } from "../../lib/records";
import { cn } from "../../lib/class-names";
import { languagePath } from "../../lib/languages";
import { discardPageCopy } from "../../lib/discard-copy";
import { useAfterSave } from "../../hooks/use-after-save";
import { Button, ConfirmDialog, focusRing, FormField, ScrollArea, useToast } from "../atoms";
import { Toggle } from "../atoms/editor";
import { EditorSection, FieldControl } from "../editor";
import { LanguageField } from "../editor/language-field";
import { SettingsHeader } from "../editor/settings-header";
import { LeavingNote } from "../editor/leaving-note";
import { UnpublishDialog } from "../editor/unpublish-dialog";
import { SchemaMarkupField, SeoTextField } from "./page-settings/fields";
import { PageList } from "./page-settings/page-list";
import { SearchResultPreview, SocialCardPreview } from "./page-settings/previews";
import {
  canonicalFor,
  DESCRIPTION_LIMIT,
  pagePreview,
  previewUrl,
  text,
  TITLE_LIMIT,
  validateCanonicalUrl,
  validatePagePath
} from "./page-settings/seo";
import type { PageRoute, SiteDefaults } from "./page-settings/seo";
import { usePageSettings } from "./page-settings/use-page-settings";
import type { SettingsViewProps } from "./index";
import { pageSettingsImport } from "../import/area-imports";
import { LazyArea, retryLazy } from "../atoms/lazy-area";

const ImportScreen = retryLazy(() => import("../import/import-screen").then((module) => ({ default: module.ImportScreen })));


const noop = () => {};

/**
 * Per-page SEO for the site's static routes (Webflow's "Page settings"): a
 * page list on the left, the selected page's settings in the middle, and
 * previews beside the fields that supply the published head.
 */
export function PageSettingsView({
  collection, initialRecordId, onDirtyChange, onOpenRecord, onSaved, onSelectionChange
}: SettingsViewProps) {
  const settings = usePageSettings(collection, { initialRecordId, onDirtyChange, onSaved });
  const { draft, isDirty, isSaving, pages, selectedId } = settings;
  const selectedPage = pages.find(({ id }) => id === selectedId);
  const selectedName = selectedPage && text(selectedPage.values, "pageName");
  const loaded = !settings.isLoading && !settings.pagesFailed;
  useEffect(() => {
    if (loaded) onSelectionChange?.({ area: "pages", id: selectedId, name: selectedName });
    return () => onSelectionChange?.();
  }, [loaded, onSelectionChange, selectedId, selectedName]);
  const toast = useToast();
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  // Required-but-empty errors only appear once a save has been attempted;
  // format errors (bad path, bad JSON) show as they're typed.
  const [showRequired, setShowRequired] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const editable = isEditable(collection);

  async function importPages(rows: Parameters<typeof settings.importPages>[0]) {
    const result = await settings.importPages(rows);
    setIsImportOpen(false);
    const notice = pageSettingsImport.notice(result.records.length, result.unmatched);
    window.setTimeout(() => toast.push({ tone: "success", ...notice, duration: 6000 }), 0);
  }

  const guard = useAfterSave(isSaving, (action) => {
    if (isDirty) {
      setPendingAction(() => action);
    } else {
      action();
    }
  });

  function selectPage(pageId: string | null, path?: string) {
    if (pageId === selectedId && (path ?? null) === settings.selectedPath) {
      return;
    }

    guard(() => {
      setCreatedId(null);
      setShowRequired(false);
      settings.selectPage(pageId, path);
    });
  }

  const values = draft?.values ?? {};
  const pageName = text(values, "pageName");
  const pagePath = text(values, "pagePath");
  const route = settings.manifest?.routes.find(({ path }) => path === pagePath);
  const otherPaths = pages.filter((page) => page.id !== draft?.id).map((page) => text(page.values, "pagePath"));
  const nameError = showRequired && !pageName.trim() ? "A page name is required." : null;
  const rawPathError = validatePagePath(pagePath, otherPaths);
  const pathError = rawPathError && (pagePath || showRequired) ? rawPathError : null;
  const canonicalError = validateCanonicalUrl(text(values, "canonicalUrl"));
  const schemaResult = parseSchemaMarkup(text(values, "schemaMarkup"));
  const blockingErrors = [
    !pageName.trim() ? "page name" : null,
    rawPathError ? "page path" : null,
    canonicalError ? "canonical URL" : null,
    schemaResult.ok ? null : "schema markup"
  ].filter((item): item is string => item !== null);

  // The "check this page" toast: one at a time, closed once the page is valid or another page opens.
  const formRef = useRef<HTMLDivElement>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  /** A page that had no settings yet. It got them to hold its place in the queue. */
  const [unpublishing, setUnpublishing] = useState<string>();
  useEffect(() => {
    if (createdId && selectedId === createdId) formRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [createdId, selectedId]);
  const blockedToast = useRef<string | null>(null);
  const isBlocked = blockingErrors.length > 0;
  useEffect(() => {
    if (isBlocked && draft) return;
    const id = blockedToast.current;
    if (!id) return;
    blockedToast.current = null;
    window.setTimeout(() => toast.dismiss(id), 0);
  }, [draft, isBlocked, toast]);

  function showInvalidField() {
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }

  async function handleSave(nextStatus?: RequestedStatus, redirect?: AwayRedirect | null) {
    // Unpublishing may carry an unfinished page; a page that's saved or queued must be complete and valid.
    if (blockingErrors.length > 0 && nextStatus !== "not_published") {
      setShowRequired(true);
      const options = {
        tone: "error" as const,
        emphasis: "tinted" as const,
        title: "Check this page’s settings",
        description: `Fix the ${blockingErrors.join(", ")} before saving.`,
        actions: [{ label: "Show field", onClick: showInvalidField }],
        onClose: () => {
          blockedToast.current = null;
        }
      };
      // Base UI's toast manager flushes synchronously; defer it out of React's update.
      window.setTimeout(() => {
        if (blockedToast.current) toast.update(blockedToast.current, options);
        else blockedToast.current = toast.push(options);
        showInvalidField();
      }, 0);
      return;
    }

    const saved = await settings.save(nextStatus, undefined, redirect);
    if (saved) {
      setShowRequired(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <PageList disabled={isImportOpen} onSelect={selectPage} settings={settings} />

      {isImportOpen ? (
        <LazyArea fallback={<div className="flex-1" />} onClose={() => setIsImportOpen(false)}>
          <ImportScreen
            collection={collection}
            existing={pages}
            fieldCopy={pageSettingsImport.fieldCopy}
            fieldKeys={pageSettingsImport.fieldKeys}
            intro={pageSettingsImport.intro}
            match={pageSettingsImport.match}
            noun={pageSettingsImport.noun}
            onClose={() => setIsImportOpen(false)}
            onImport={importPages}
            title={pageSettingsImport.title}
            verb={pageSettingsImport.verb}
          />
        </LazyArea>
      ) : draft ? (
        <section
          aria-label={`${pageName || "Untitled page"} settings`}
          className="flex min-h-0 min-w-0 flex-1 flex-col bg-cms-bg"
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              if (editable && isDirty && !isSaving) void handleSave();
            }
          }}
        >
          {/* Same header as a record: the page's name and save state, then the publish actions —
              Save keeps a draft; Queue to publish / Move to draft / Unpublish / Revert to live are explicit.
              The URL is a read-only field in the form, not a chip here. */}
          <SettingsHeader
            editor={{ collection, onOpenRecord, onSave: handleSave, settings }}
            more={editable ? [{ label: "Import page settings", icon: <UploadIcon aria-hidden="true" className="size-4" />, onSelect: () => guard(() => { if (isDirty) void settings.discard(); setIsImportOpen(true); }) }] : undefined}
            title={pageName || "Untitled page"}
          />
          {settings.lastSaved && shownStatus(collection.id, settings.lastSaved) === "queued_to_unpublish" ? (
            <LeavingNote
              collectionId={collection.id}
              id={draft.id}
              key={draft.id}
              modifiedAt={settings.lastSaved.modifiedAt}
              onChange={editable ? () => setUnpublishing(draft.id) : undefined}
            />
          ) : null}

          <div className="flex min-h-0 flex-1">
            <ScrollArea className="min-h-0 min-w-0 flex-1" viewportClassName="[overflow-anchor:none]">
              {/* Same readable column as the record editor (RecordEditorLayout.Body). */}
              <div className="w-full" ref={formRef}>

                <PageSettingsForm
                  canonicalError={canonicalError}
                  editable={editable}
                  fields={collection.fields}
                  language={settings.language}
                  nameError={nameError}
                  onUpdateValue={settings.updateValue}
                  onUpload={settings.uploadAsset}
                  own={settings.own}
                  pathError={pathError}
                  record={draft}
                  saved={settings.lastSaved}
                  route={route}
                  retired={Boolean(settings.manifest && !route && isOnSite(collection.id, draft))}
                  stale={settings.routeStatus === "failed"}
                  site={settings.site}
                  stored={settings.stored}
                  uploadingField={settings.uploadingField}
                />
              </div>
            </ScrollArea>
          </div>
        </section>
      ) : settings.selectedRoute ? (
        <NewPageSettings
          editable={editable && canCreate(collection)}
          onAdd={async () => setCreatedId((await settings.createPage()) ?? null)}
          onUnpublish={async () => setUnpublishing(await settings.createPage())}
          route={settings.selectedRoute}
          settings={settings}
        />
      ) : (
        <div className="grid min-w-0 flex-1 place-items-center p-8 text-center" role="status">
          <p className="m-0 text-ui text-cms-subtle">
            {settings.isLoading ? "Loading pages…" : settings.pagesFailed ? "Retry loading Pages to see your settings." :
              settings.selectedPath ? `${settings.selectedPath} is no longer in this build. Select another route.` :
              settings.missing.length ? "Select a route to preview its default search settings." :
              pages.length === 0 ? "No page settings yet. Routes come from the website’s code." : "Select a page to edit its settings."}
          </p>
        </div>
      )}

      {unpublishing && unpublishing === draft?.id ? (
        <UnpublishDialog
          collectionId={collection.id}
          ids={[unpublishing]}
          onClose={() => setUnpublishing(undefined)}
          onOpen={onOpenRecord && (({ collectionId, id }) => onOpenRecord(collectionId, id))}
          onUnpublish={(redirect) => void handleSave("not_published", redirect)}
          title={`Unpublish “${pageName}”`}
        />
      ) : null}
      <ConfirmDialog
        {...discardPageCopy}
        onConfirm={() => pendingAction?.()}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null);
          }
        }}
        open={pendingAction !== null}
      />
    </div>
  );
}

function NewPageSettings({ editable, onAdd, onUnpublish, route, settings }: {
  editable: boolean;
  onAdd: () => void;
  onUnpublish: () => void;
  route: PageRoute;
  settings: ReturnType<typeof usePageSettings>;
}) {
  const siteUrl = useClientSiteOrigin();
  const { adding, addError, routeStatus, site } = settings;
  const preview = pagePreview({}, site.titleTemplate, route);
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [route.path]);
  useEffect(() => {
    if (addError) retry.current?.focus();
  }, [addError]);
  return (
    <ScrollArea className="min-w-0 flex-1">
      <section aria-label="Website defaults" className="grid max-w-160 gap-4 p-6">
        <div className="grid gap-1.5">
          <h2 className={cn("m-0 break-all rounded-cms text-ui-lg font-semibold text-cms-text", focusRing)} ref={heading} tabIndex={-1}>{route.path}</h2>
          <p className="m-0 text-ui leading-5 text-cms-muted">
            This page uses the website’s defaults. Add settings to edit how it appears in search and when shared.
          </p>
        </div>
        <SearchResultPreview description={preview.description} faviconSrc={site.favicon} siteName={site.siteName} title={preview.renderedTitle} url={previewUrl(route.path, siteUrl, site.canonicalOrigin)} />
        {editable ? (
          <div className="grid justify-items-start gap-2">
            <p className="m-0 text-ui leading-5 text-cms-subtle">The address stays the same. Changes take effect after publishing.</p>
            <Button className="h-auto min-h-control-sm max-w-full py-1.5" disabled={adding || addError || routeStatus !== "ready"} onClick={onAdd} variant="primary">
              <PlusIcon aria-hidden="true" className="shrink-0" size={14} />
              <span className="min-w-0 break-all">{adding ? "Adding settings…" : `Add search settings for ${route.path}`}</span>
            </Button>
            {route.path === "/" ? null : <Button disabled={adding || addError || routeStatus !== "ready"} onClick={onUnpublish}>Unpublish</Button>}
            {addError || routeStatus === "failed" ? (
              <div className="grid justify-items-start gap-2 text-ui text-cms-text" role="alert">
                {addError ? "Couldn’t confirm these settings. Check the latest routes before trying again." : "The last build is shown. Check the live routes to continue."}
                <Button onClick={settings.refreshRoutes} ref={retry} variant="primary">Check live routes</Button>
              </div>
            ) : null}
          </div>
        ) : <p className="text-ui text-cms-subtle">Ask an editor with access to add these settings.</p>}
      </section>
    </ScrollArea>
  );
}

type PageSettingsFormProps = {
  canonicalError: string | null;
  editable: boolean;
  fields: CmsField[];
  /** What the page is shown and edited in. Empty for the original. */
  language: string;
  nameError: string | null;
  onUpdateValue: (fieldKey: string, value: CmsRecordValue) => void;
  onUpload: ReturnType<typeof usePageSettings>["uploadAsset"];
  /** Only what the page says in `language`. */
  own: CmsRecord | null;
  pathError: string | null;
  record: NonNullable<ReturnType<typeof usePageSettings>["draft"]>;
  retired: boolean;
  route?: PageRoute;
  saved: CmsRecord | null;
  stale: boolean;
  site: SiteDefaults;
  /** The page in every language. */
  stored: CmsRecord | null;
  uploadingField: string | null;
};

function PageSettingsForm({
  canonicalError,
  editable,
  fields,
  language,
  nameError,
  onUpdateValue,
  onUpload,
  own,
  pathError,
  record,
  retired,
  route,
  saved,
  stale,
  site,
  stored,
  uploadingField
}: PageSettingsFormProps) {
  const siteUrl = useClientSiteOrigin();
  const values = record.values;
  const pagePath = text(values, "pagePath");
  const { description: descriptionFallback, renderedTitle, titleToShare, socialTitle, socialDescription, image } = pagePreview(values, site.titleTemplate, route);
  const pageUrl = previewUrl(text(values, "canonicalUrl") || languagePath(pagePath || "/", language), siteUrl, site.canonicalOrigin);
  const socialImage = image || site.defaultOgImage;
  // Values an earlier version of Source saved. Offered only while there's one to clear or change.
  const held = (key: string) => Boolean(text(values, key) || (saved?.id === record.id && text(saved.values, key)));

  // Labels and help come from the registry when it defines the field; the
  // fallbacks keep the form usable against an older registry.
  function label(key: string, fallback: string): string {
    return fields.find((field) => field.key === key)?.label ?? fallback;
  }

  function imageField(key: string, fallbackLabel: string, helpText: string): ImageField {
    const found = fields.find((field) => field.key === key);
    const base: ImageField =
      found?.type === "image" ? (found as ImageField) : { key, label: fallbackLabel, type: "image", bucket: "cms-assets", accept: "image/*" };
    return { ...base, helpText };
  }

  // The website's own values are in its original language.
  const fromWebsite = (value: string | undefined) => (route && !language ? value : undefined);
  const ownUrl = pagePath ? previewUrl(languagePath(pagePath, language), siteUrl, site.canonicalOrigin) : undefined;
  const websiteSchema = useMemo(() => route?.schema?.length ? JSON.stringify(route.schema.length === 1 ? route.schema[0] : route.schema, null, 2) : undefined, [route]);

  const bind = (key: string) => ({
    onChange: (value: string) => onUpdateValue(key, value),
    value: text(values, key)
  });

  // Empty sharing text means the page is shared under its SEO title and description, so nothing is stored to say so.
  // Someone who empties both while typing isn't turning that on.
  const [sharingOpen, setSharingOpen] = useState<string | null>(null);
  const sharesSeo = !language && !text(values, "ogTitle") && !text(values, "ogDescription") && sharingOpen !== record.id;

  function shareSeo(same: boolean) {
    // Turned off, both start from what is shared now.
    onUpdateValue("ogTitle", same ? "" : titleToShare);
    onUpdateValue("ogDescription", same ? "" : descriptionFallback);
    setSharingOpen(same || titleToShare || descriptionFallback ? null : record.id);
  }

  const bindSharing = (key: string, shared: string) => ({
    disabled: sharesSeo,
    onChange(value: string) {
      if (!language) setSharingOpen(record.id);
      onUpdateValue(key, value);
    },
    value: sharesSeo ? shared : text(values, key)
  });

  const renderImage = (field: ImageField, websiteImage?: string) => (
    <FieldControl
      field={field}
      onAssetUpload={onUpload}
      onGalleryItemUpload={noop}
      onGalleryUpload={noop}
      onUpdateValue={(key, value) => onUpdateValue(key, typeof value === "string" ? value : "")}
      liveValue={record.liveValues ? record.liveValues[field.key] : undefined}
      readOnly={!editable}
      recordId={record.id}
      uploadingField={uploadingField}
      value={record.values[field.key]}
      websiteImage={websiteImage}
    />
  );

  // The same frame as an item's fields: where each value comes from while another language is shown.
  const framed = (key: string, control: ReactNode) => {
    const field = fields.find((candidate) => candidate.key === key);
    if (!language || !field) return control;
    return (
      <LanguageField editable={editable} field={field} key={`${language}:${key}`} onChange={(value) => onUpdateValue(key, value)} original={stored?.values[key]} own={own?.values[key]}>
        {control}
      </LanguageField>
    );
  };

  const siteImageHint = site.defaultOgImage && !route?.image ? "The site’s default share image is used until you choose another." : "Recommended 1200 × 630.";

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" disabled={!editable}>
      <EditorSection title="Page">
        {retired ? <p className="mt-0 mb-4 text-ui leading-5 text-cms-muted">This route was missing from the last checked build. Its settings are preserved here. Publishing them won’t create a website page.</p> : null}
        {framed("pageName", <SeoTextField {...bind("pageName")} error={nameError} hint="Only shown in the CMS." label={label("pageName", "Page name")} required />)}
        <PageUrlField error={pathError} path={language && !pathError ? languagePath(pagePath, language) : pagePath} siteUrl={retired ? "" : siteUrl} />
      </EditorSection>

      <EditorSection title="SEO">
        {framed("metaTitle", <SeoTextField
          {...bind("metaTitle")}
          countValue={renderedTitle}
          hint={site.titleTemplate.includes("%s") ? "The character count includes the site title template." : "The title tag for browser tabs and search results."}
          label={label("metaTitle", "Title tag")}
          limit={TITLE_LIMIT}
          placeholder={text(values, "searchTitle") || route?.title}
          websiteValue={fromWebsite(text(values, "searchTitle") || route?.title)}
        />)}
        {framed("metaDescription", <SeoTextField
          {...bind("metaDescription")}
          countValue={descriptionFallback}
          hint={route ? "Clear it to use the page’s own description again." : "Summarise this page in a sentence or two."}
          label={label("metaDescription", "Meta description")}
          limit={DESCRIPTION_LIMIT}
          multiline
          placeholder={text(values, "searchDescription") || route?.description}
          websiteValue={fromWebsite(text(values, "searchDescription") || route?.description)}
        />)}
        {held("searchTitle") ? framed("searchTitle", <SeoTextField {...bind("searchTitle")} hint="Saved by an earlier version. The website uses it while Title tag is empty." label="Older search title" />) : null}
        {held("searchDescription") ? framed("searchDescription", <SeoTextField {...bind("searchDescription")} hint="Saved by an earlier version. The website uses it while Meta description is empty." label="Older search description" multiline />) : null}
        {held("searchImage") ? framed("searchImage", renderImage({
          ...imageField("searchImage", "Older search image", "Saved by an earlier version. The website uses it while Open Graph image is empty."),
          label: "Older search image"
        })) : null}
        {framed("canonicalUrl", <SeoTextField
          {...bind("canonicalUrl")}
          error={canonicalError}
          hint={site.canonicalOrigin && site.canonicalOrigin !== siteUrl
            ? `This site uses ${site.canonicalOrigin} for search and sharing. Change it only when another URL is the primary copy.`
            : "Change it only when another URL is the primary copy."}
          label={label("canonicalUrl", "Canonical URL")}
          placeholder={ownUrl}
          websiteValue={fromWebsite(ownUrl)}
        />)}
        {fields.some(({ key }) => key === "noindex") ? (
          framed("noindex", <FormField description="Off by default. Visitors can still open the page. It’s also left out of the sitemap." inline label="Hide this page from search engines">
            <Toggle checked={Boolean(values.noindex)} disabled={!editable} onChange={(noindex) => onUpdateValue("noindex", noindex)} />
          </FormField>)
        ) : null}
        {!retired && !values.noindex && renderedTitle && descriptionFallback ? (
          <SearchResultPreview description={descriptionFallback} faviconSrc={site.favicon} siteName={site.siteName} title={renderedTitle} url={pageUrl} />
        ) : null}
        {!retired && (stale || !route) ? (
          <p className="mb-0 mt-2 text-ui leading-5 text-cms-subtle">
            {route ? "Preview uses the last checked build." : "Website defaults are unavailable. Only values entered here can be previewed."}
          </p>
        ) : null}
      </EditorSection>

      <EditorSection title="Open Graph">
        <p className="-mt-1 mb-3 text-ui leading-5 text-cms-subtle">How this page looks when it’s shared on social platforms and in messages.</p>
        <div className="contents" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSharingOpen(null); }}>
          {language ? null : (
            <FormField inline label="Use the SEO title and description">
              <Toggle checked={sharesSeo} disabled={!editable} onChange={shareSeo} />
            </FormField>
          )}
          {framed("ogTitle", <SeoTextField
            {...bindSharing("ogTitle", titleToShare)}
            countValue={socialTitle}
            label={label("ogTitle", "Open Graph title")}
            limit={TITLE_LIMIT}
            placeholder={titleToShare}
          />)}
          {framed("ogDescription", <SeoTextField
            {...bindSharing("ogDescription", descriptionFallback)}
            countValue={socialDescription}
            label={label("ogDescription", "Open Graph description")}
            limit={DESCRIPTION_LIMIT}
            multiline
            placeholder={descriptionFallback}
          />)}
        </div>
        {framed("ogImage", renderImage(imageField("ogImage", "Open Graph image", siteImageHint), fromWebsite(socialImage)))}
        <SocialCardPreview description={socialDescription} imageSrc={socialImage} title={socialTitle} url={pageUrl} />
      </EditorSection>

      <EditorSection title="Schema markup">
        {framed("schemaMarkup", <SchemaMarkupField key={record.id} readOnly={!editable} websiteValue={fromWebsite(websiteSchema)} {...bind("schemaMarkup")} />)}
      </EditorSection>
    </fieldset>
  );
}

/**
 * The page's address. The site's code sets the route, so it's a link to the
 * live page rather than an input; a stored route that isn't valid still shows
 * its error, since it blocks saving.
 */
function PageUrlField({ error, path, siteUrl }: { error: string | null; path: string; siteUrl: string | undefined }) {
  const hintId = useId();
  const errorId = useId();
  const address = path && !error && siteUrl !== "" ? canonicalFor(path, siteUrl) : null;
  const chipClass = "flex h-6 min-w-0 items-center gap-1.5 rounded-cms bg-cms-surface px-2 font-mono text-ui text-cms-subtle";
  return (
    <div className="mb-4 grid gap-1.5 last:mb-0">
      <span className="text-ui font-medium text-cms-muted">URL</span>
      <span className="-mt-1 text-ui leading-5 text-cms-subtle" id={hintId}>Set by the site’s code.{address ? " Open it to see the live page." : ""}</span>
      {address ? (
        <a aria-describedby={hintId} className={cn(chipClass, "transition-colors hover:bg-cms-raised hover:text-cms-text", focusRing)} href={address} rel="noreferrer" target="_blank">
          <ArrowSquareOutIcon aria-hidden="true" className="shrink-0" size={12} />
          <span className="truncate">{address}</span>
        </a>
      ) : (
        <span aria-describedby={error ? errorId : hintId} className={chipClass}>
          <span className="truncate">{path || "No route yet"}</span>
        </span>
      )}
      {error ? <span className="text-ui text-cms-danger" id={errorId}>{error}</span> : null}
    </div>
  );
}
