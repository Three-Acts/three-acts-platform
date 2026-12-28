import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { ArrowsClockwiseIcon, SpinnerGapIcon, WarningCircleIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { languagePath, pagePath } from "../../lib/languages";
import { useLanguages, useWorkspaceActions } from "../../workspace";
import { useCmsConnection } from "../../cms/backend-context";
import { Button, IconButton, Tooltip } from "../atoms";
import { previewDocument } from "./preview-frame";
import { lacksRenderer, previewItems, requestPreview, type PreviewTarget } from "./preview-document";
import { previewNavigation, type PreviewSelection } from "./preview-navigation";
import { loadPreview } from "./preview-loader";
import { PreviewViewport } from "./preview-viewport";
import { PreviewPagePicker } from "./preview-page-picker";

type SitePreviewProps = {
  features: readonly string[];
  /** The site has no renderer, so nothing can be shown here. */
  onUnavailable: () => void;
  renderTopBar: (controls: ReactNode, devices: ReactNode) => ReactNode;
  target?: PreviewTarget;
};

/** Discard a site's draft and its in-flight renders before painting a different context. */
export function SitePreview(props: SitePreviewProps) {
  const { backend, workspace, site } = useCmsConnection();
  const scope = [backend.name, workspace?.key, site?.slug, props.target?.collectionId, props.target?.recordId, props.features];
  return <PreviewSession key={JSON.stringify(scope)} {...props} />;
}

function PreviewSession({ features: initialFeatures, onUnavailable, renderTopBar, target }: SitePreviewProps) {
  // Returning focus from the frame refreshes access. The session key already
  // handles changed capabilities. An equivalent list must not restart a build.
  const [features] = useState(initialFeatures);
  const { apiFetch, backend, site } = useCmsConnection();
  const { current: language, nameOf, others } = useLanguages();
  const { languages } = useWorkspaceActions();
  const siteName = site?.name ?? "Site";
  const isMock = backend.name === "mock";
  const siteUrl = site?.siteUrl;
  const picker = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLElement>(null);
  const visible = useRef<HTMLIFrameElement>(null);
  const staging = useRef<HTMLIFrameElement>(null);
  const followed = useRef(language);
  const [{ current, incoming, request, queued, failure }, dispatch] = useReducer(previewNavigation, { request: { target, language } });

  const unavailable = useRef(onUnavailable);
  useEffect(() => { unavailable.current = onUnavailable; });
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(selection: PreviewSelection) {
      const { anchor, language, navigation, path, target } = selection;
      const payload = { target, path: path && languagePath(path, language), locale: language || undefined };
      const page = await loadPreview(async () => isMock
        ? (await import("../../cms/mock-preview")).requestMockPreview(payload, features, signal, navigation)
        : requestPreview(apiFetch, payload, signal), signal);
      if (signal.aborted) return;
      const channel = crypto.randomUUID();
      dispatch({
        type: "rendered", request: selection,
        frame: { selection, channel, document: previewDocument(page, channel, siteUrl, anchor), path: pagePath(page.path, language), items: previewItems(page, language) }
      });
    }
    void load(request).catch((error: unknown) => {
      if (signal.aborted) return;
      if (lacksRenderer(error)) unavailable.current();
      else dispatch({ type: "failed", request, error });
    });
    return () => controller.abort();
  }, [apiFetch, features, isMock, request, siteUrl]);

  function restoreFocus() {
    const trigger = picker.current;
    (trigger && !trigger.disabled ? trigger : canvas.current)?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== "null") return;
      const message = event.data;
      if (message?.type === "three-acts:preview-ready" && incoming && message.channel === incoming.channel &&
          event.source === staging.current?.contentWindow) {
        dispatch({ type: "ready", channel: incoming.channel });
        return;
      }
      if (!current || event.source !== visible.current?.contentWindow ||
          message?.type !== "three-acts:preview-link" || message.channel !== current.channel ||
          typeof message.path !== "string" || typeof message.hash !== "string") return;
      // A link to the page in another language moves the whole workspace to it, like the switcher.
      const language = others.find(tag => pagePath(message.path, tag) !== message.path) ?? "";
      const path = pagePath(message.path, language);
      if (!current.items.some(item => item.path === path)) return;
      restoreFocus();
      followed.current = language;
      languages.select(language);
      dispatch({ type: "open", request: { target, path, language, anchor: message.hash, navigation: true } });
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [current, incoming, languages, others, target]);

  useEffect(() => {
    if (!incoming || !request) return;
    const timer = window.setTimeout(() => dispatch({ type: "failed", request, error: { code: "timeout" } }), 15000);
    return () => window.clearTimeout(timer);
  }, [incoming, request]);

  const selection = queued ?? request;
  const selectedPath = selection?.path ?? current?.path ?? failure?.request.path;
  // The language chosen in the top bar opens the same page in it.
  useEffect(() => {
    if (followed.current === language) return;
    followed.current = language;
    dispatch({ type: "open", request: { target, path: selectedPath, language, navigation: true } });
  }, [language, selectedPath, target]);
  const selected = current?.items.find(item => item.path === selectedPath);
  const name = selected ? [selected.label, selected.position, language && nameOf(language)].filter(Boolean).join(" · ") : "preview";
  const progress = request ? `Loading ${name}…` : current && !failure ? `Loaded ${name}` : "";
  const retry = (request: PreviewSelection) => {
    restoreFocus();
    dispatch({ type: "open", request });
  };
  const refresh = () => dispatch({
    type: "open", request: { ...(current?.selection ?? failure?.request ?? { target, language }), navigation: false }
  });
  const controls = (
    <>
      <PreviewPagePicker
        failed={Boolean(failure)}
        loading={Boolean(request)}
        triggerRef={picker}
        items={current?.items}
        onChange={path => dispatch({ type: "open", request: { target, path, language, navigation: true } })}
        value={selectedPath ?? ""}
      />
      <span className="sr-only" role="status" aria-atomic="true">{progress}</span>
      <Tooltip content="Refresh preview">
        <IconButton aria-label="Refresh preview" aria-disabled={Boolean(request)} onClick={() => { if (!request) refresh(); }}>
          <ArrowsClockwiseIcon aria-hidden="true" className={request ? "motion-safe:animate-spin" : undefined} size={14} />
        </IconButton>
      </Tooltip>
    </>
  );
  const overlay = failure ? (
    <section className="absolute top-4 z-20 flex w-95 max-w-[95%] flex-col items-start gap-3 rounded-cms-lg border border-cms-line-strong bg-cms-surface p-4 shadow-lg">
      <div role="alert">
        <h2 className="m-0 flex items-center gap-2 font-medium"><WarningCircleIcon aria-hidden="true" size={15} />{failure.problem.title}</h2>
        <p className="m-0 mt-2 text-cms-muted">{failure.problem.detail}</p>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => retry(failure.request)}>Retry</Button>
        {failure.problem.home && failure.request.path !== "/" ? (
          <Button onClick={() => retry({ path: "/", language })}>Preview home page</Button>
        ) : null}
      </div>
      {current && <IconButton className="absolute right-2 top-2" aria-label="Dismiss preview error" onClick={() => { restoreFocus(); dispatch({ type: "dismiss" }); }}>
        <XIcon aria-hidden="true" size={14} />
      </IconButton>}
    </section>
  ) : request && !current ? (
    <p className="absolute m-0 flex items-center gap-2 text-cms-muted" aria-hidden="true">
      <SpinnerGapIcon aria-hidden="true" className="motion-safe:animate-spin" size={14} />
      {request.navigation ? "Opening page…" : "Rendering saved drafts…"}
    </p>
  ) : null;

  return (
    <PreviewViewport canvas={canvas} busy={Boolean(request)} overlay={overlay} renderTopBar={devices => renderTopBar(controls, devices)}>
      {width => [current, incoming].map(frame => frame && (
        <iframe
          aria-hidden={frame === incoming || undefined}
          className={cn("absolute inset-0 size-full border-0 bg-cms-surface", frame === incoming && "pointer-events-none opacity-0")}
          inert={frame === incoming}
          key={frame.channel}
          ref={frame === incoming ? staging : visible}
          referrerPolicy="no-referrer"
          sandbox="allow-scripts"
          srcDoc={frame.document}
          title={`${siteName} at ${width} px`}
        />
      ))}
    </PreviewViewport>
  );
}
