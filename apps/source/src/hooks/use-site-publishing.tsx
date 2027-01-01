/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useToast } from "../components/atoms";
import { useCmsConnection } from "../cms/backend-context";
import { useScheduleFailures } from "./use-schedule-failures";
import { checkDeployment, deploymentChecks, expiredCheck, type DeploymentCheck } from "../cms/deployment-checks";
import { publishTargets } from "../cms/publish-targets";
import type { CmsBackend, PublishTarget, ReviewedRecord, SitePublishing } from "../cms/types";
import { destinationUrl, reviewedVersions, type PublishChange } from "../components/workspace/publish-review-data";
import type { SchedulePanel } from "../components/workspace/schedule-publish";
import { publishToast, type PublishToast } from "../lib/publishing-copy";
import { journalWarning } from "../lib/journal-warning";

type ReviewMode = "publish" | "deployment";
/** What the review starts with. Without items it covers the whole queue; the person still confirms. */
type ReviewStart = { initialPanel?: SchedulePanel; initialTargets?: PublishTarget[]; items?: PublishChange[] };
type ToastAction = { label: string; onClick: () => void };
export type PublishRun = "publish" | "rebuild" | "preview";
/** One saved record to show on staging before it's published, and the page to open. Without a record, the queue alone. */
export type StagingPreview = { path: string; record?: ReviewedRecord };

type SitePublishingValue = {
  /** The Vercel project behind the site; null while loading, when it couldn't be read, or on a backend that can't publish. */
  info: SitePublishing | null;
  infoState: "loading" | "ready" | "error";
  refresh: (reportError?: boolean) => Promise<boolean>;
  pendingCheck: (target: PublishTarget) => DeploymentCheck | undefined;
  checkStatus: (target: PublishTarget) => Promise<void>;
  checking: PublishTarget | null;
  /** Domain changes answer with the new setup. */
  setInfo: (info: SitePublishing) => void;
  /** The website still builds from a publish that this tab didn't follow to its end. */
  stillBuilding: boolean;
  /** What's running: a publish (queue, then rebuild) or a rebuild alone. */
  running: PublishRun | null;
  publish: (changes: PublishChange[], targets: PublishTarget[], scope?: "selected") => void;
  beforePublish: () => Promise<unknown>;
  onScheduledPublish: () => void;
  rebuild: (targets?: PublishTarget[]) => void;
  /** Builds staging with the queue and one record, then offers the page. */
  previewOnStaging: (preview: StagingPreview) => void;
  activeTarget: PublishTarget | null;
  /** The top bar's publish panel: open for a publish, or to retry a rebuild. */
  review: ReviewStart & { mode: ReviewMode; open: boolean };
  openReview: (mode: ReviewMode, start?: ReviewStart) => void;
  openItemReview: (item: PublishChange) => void;
  closeReview: () => void;
};

const SitePublishingContext = createContext<SitePublishingValue | null>(null);

/** An item that can't be read keeps its version. The review then refuses it with the reason. */
function currentVersions(backend: CmsBackend, changes: PublishChange[]) {
  return Promise.all(changes.map(change => backend.data.getRecord(change.collection.id, change.id)
    .then(({ modifiedAt }) => ({ ...change, modifiedAt }), () => change)));
}

type ProviderProps = {
  children: ReactNode;
  /** Runs before the queue is published (e.g. save the open record's pending edits). */
  beforePublish?: () => Promise<unknown>;
  onPublished?: () => void;
  /** Who is signed in, so that what one person has seen isn't hidden from the next. */
  person: string;
};

/**
 * Publishing for one site: its Vercel setup (for Settings › Publishing and the
 * publish panel's destination) and the publish and rebuild runs. Each run is
 * one toast, moved from "Publishing…" through "Rebuilding…" to its result, so
 * the progress sits over the page instead of in it.
 */
export function SitePublishingProvider({ beforePublish, children, onPublished, person }: ProviderProps) {
  const { backend, workspace, site } = useCmsConnection();
  const scope = `${backend.name}:${workspace?.key ?? "default"}/${site?.slug ?? "main"}`;
  const checks = useMemo(() => {
    try {
      return deploymentChecks(scope, window.localStorage);
    } catch {
      return deploymentChecks(scope);
    }
  }, [scope]);
  const [checking, setChecking] = useState<PublishTarget | null>(null);
  const checkingRef = useRef(false);
  const request = useRef(0);
  const toast = useToast();
  const [info, setInfoState] = useState<SitePublishing | null>(null);
  const [infoState, setInfoLoadState] = useState<"loading" | "ready" | "error">(backend.publishing ? "loading" : "ready");
  const [running, setRunning] = useState<PublishRun | null>(null);
  const [activeTarget, setActiveTarget] = useState<PublishTarget | null>(null);
  const [review, setReview] = useState<SitePublishingValue["review"]>({ mode: "publish", open: false });
  const runningRef = useRef<PublishRun | null>(null);
  const infoRef = useRef<SitePublishing | null>(null);
  // Latest callbacks, so a run that outlives a render still calls the current ones.
  const callbacks = useRef({ beforePublish, onPublished });
  useEffect(() => {
    callbacks.current = { beforePublish, onPublished };
  });

  const setInfo = useCallback((next: SitePublishing) => {
    request.current++;
    infoRef.current = next;
    setInfoState(next);
    setInfoLoadState("ready");
  }, []);

  const refresh = useCallback((reportError = false) => {
    if (!backend.publishing) return Promise.resolve(false);
    const version = ++request.current;
    return backend.publishing.get().then(
      next => {
        if (request.current !== version) return false;
        setInfo(next);
        return true;
      },
      () => {
        if (request.current !== version) return false;
        // Keep what's shown. Only a first load with nothing to show is an error.
        if (!infoRef.current) setInfoLoadState("error");
        else if (reportError) toast.push({ tone: "warning", title: "Couldn’t refresh publishing", description: "Check your connection and try again." });
        return false;
      }
    );
  }, [backend, setInfo, toast]);

  const pendingCheck = useCallback((target: PublishTarget) => {
    const address = info?.destinations?.[target];
    return address ? checks.read(target, address) : undefined;
  }, [checks, info]);

  const checkStatus = useCallback(async (target: PublishTarget) => {
    if (!backend.publishing || checkingRef.current || runningRef.current) return;
    const address = infoRef.current?.destinations?.[target];
    const check = address && checks.read(target, address);
    if (!check) return;
    checkingRef.current = true;
    setChecking(target);
    const name = target === "staging" ? "Staging" : "Production";
    try {
      if (expiredCheck(check)) {
        checks.update(check, true);
        return;
      }
      const current = await backend.publishing.get();
      if (current.destinations?.[target] !== address || (check.version && current.environments?.[target]?.version !== check.version)) {
        toast.push({ tone: "warning", title: `${name} has changed`, description: "Check the original destination at your host." });
        return;
      }
      const result = await checkDeployment(backend.publishing, check, checks, sites => toast.push(journalWarning(workspace?.slug, sites, "publish")));
      if (target === "production" && (result === "ready" || result === "failed")) callbacks.current.onPublished?.();
      if (result === "superseded") return;
      const detail = [check.id, check.revision && `Revision ${check.revision.slice(0, 12)}`].filter(Boolean).join(" · ");
      if (result === "ready") toast.push({ tone: "success", title: `${name} build confirmed`, description: detail, duration: 8000 });
      else if (result === "failed") toast.push({ tone: "error", title: `${name} build failed or was canceled`, description: detail });
      else toast.push({ tone: "warning", title: `${name} still unconfirmed`, description: "Check the existing build again in a few minutes." });
    } catch {
      toast.push({ tone: "warning", title: `Couldn’t check ${name}`, description: "The build reference is saved. Try again when connected." });
    } finally {
      checkingRef.current = false;
      setChecking(null);
      void refresh();
    }
  }, [backend, checks, refresh, toast, workspace?.slug]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A publish from before a reload, or from someone else, is followed here until it's decided.
  const followed = useRef(false);
  const stillBuilding = !running && info?.waiting === "building";
  useEffect(() => {
    if (running || !info) return;
    if (info.waiting === "building") {
      followed.current = true;
      // A new object on every answer, so this keeps asking until the answer changes.
      const timer = window.setTimeout(() => void refresh().then(ok => { if (!ok) setInfoState(current => current && { ...current }); }), 10_000);
      return () => window.clearTimeout(timer);
    }
    if (followed.current || info.waiting) callbacks.current.onPublished?.();
    followed.current = false;
    if (info.waiting === "failed") toast.push({ ...publishToast({ kind: "failure", target: "production", reason: "The build failed. The previous site is still available. Your changes are still queued.", completed: [], unconfirmed: false }) });
  }, [info, refresh, running, toast]);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const prepare = useCallback(() => callbacks.current.beforePublish?.() ?? Promise.resolve(), []);
  const onScheduledPublish = useCallback(() => {
    if (!mounted.current) return;
    callbacks.current.onPublished?.();
    void refresh();
  }, [refresh]);

  // Leaving mid-publish would orphan the run; the browser asks first.
  useEffect(() => {
    if (!running) return;
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [running]);

  // One message however often someone asks, gone by itself or when the run ends.
  // Several would push the run's own toast, and its Try again, past the toast limit.
  const busyNotice = useRef("");
  const clearBusyNotice = useCallback(() => {
    if (busyNotice.current) toast.dismiss(busyNotice.current);
    busyNotice.current = "";
  }, [toast]);

  const openReview = useCallback((mode: ReviewMode, start?: ReviewStart) => {
    // A second run can't start, so don't offer one that would be dropped.
    if (runningRef.current || (mode === "publish" && infoRef.current?.waiting === "building")) {
      clearBusyNotice();
      busyNotice.current = toast.push({ tone: "warning", title: runningRef.current === "preview" ? "Still building the preview" : "Still publishing", description: "Wait for it to finish, then publish again.", duration: 5000 });
      return;
    }
    setReview({ ...start, mode, open: true });
    void refresh();
  }, [clearBusyNotice, refresh, toast]);
  const closeReview = useCallback(() => setReview((current) => ({ ...current, open: false })), []);
  useScheduleFailures(person, () => openReview("publish"));

  const run = useCallback(
    async (targets: PublishTarget[], changes?: PublishChange[], scope?: "selected") => {
      // State alone can't stop two clicks in the same frame.
      if (runningRef.current || !targets.length || (scope && !changes?.length)) return;
      const records = changes && reviewedVersions(changes);
      const mode = records?.length ? "publish" : "rebuild";
      runningRef.current = mode;
      setRunning(mode);

      // One toast follows the run. Closing it mid-run is allowed: the result
      // then arrives as a new toast, since a closed toast can't be updated.
      let id = "";
      let closed = false;
      const markClosed = () => {
        closed = true;
      };
      const show = (state: PublishToast, actions?: ToastAction[]) => ({ ...publishToast(state), actions, onClose: markClosed });
      const open = (state: PublishToast, actions?: ToastAction[]) => {
        closed = false;
        id = toast.push(show(state, actions));
      };
      const progress = (state: PublishToast) => {
        if (!closed) toast.update(id, show(state));
      };
      const finish = (state: PublishToast, actions?: ToastAction[]) => {
        if (closed) open(state, actions);
        else toast.update(id, show(state, actions));
      };
      open({ kind: "starting", mode });
      try {
        const result = await publishTargets({
          backend, checks, targets, reviewed: records, scope, destinations: infoRef.current?.destinations, environments: infoRef.current?.environments,
          beforePublish: prepare,
          onPublished: () => callbacks.current.onPublished?.(),
          onJournalRebuildFailure: (sites) => toast.push(journalWarning(workspace?.slug, sites, "publish")),
          onProgress: (target, phase) => {
            setActiveTarget(target);
            progress({ kind: phase, target });
          }
        });
        if (result.ok) {
          const live = result.completed.includes("production");
          const address = destinationUrl(infoRef.current?.destinations?.[live ? "production" : "staging"] ?? undefined);
          finish({ kind: "success", count: records?.length ?? 0, targets: result.completed }, address
            ? [{ label: live ? "Open live site" : "Open staging site", onClick: () => { window.open(address, "_blank", "noopener"); } }] : undefined);
        } else {
          // Only retry the failed destination. A new review is required to
          // continue to production after an unsuccessful staging build.
          const { target, reason, retry, completed } = result;
          const actions = retry ? [{
            label: retry === "deployment" ? "Retry rebuild" : "Try again",
            onClick: async () => {
              // The server changed the items when it put them back, so review the versions that are there now.
              const items = retry === "publish" && scope && changes ? await currentVersions(backend, changes) : undefined;
              // While another run is on, the panel can't open: keep this failure to retry from.
              if (!runningRef.current) toast.dismiss(id);
              openReview(retry, { initialTargets: [target], items });
            }
          }] : [{ label: "Check status", onClick: () => { toast.dismiss(id); void checkStatus(target); } }];
          finish({ kind: "failure", target, reason, completed, unconfirmed: retry === null }, actions);
        }
      } finally {
        void refresh();
        clearBusyNotice();
        runningRef.current = null;
        setActiveTarget(null);
        setRunning(null);
      }
    },
    [backend, checkStatus, checks, clearBusyNotice, openReview, prepare, refresh, toast, workspace?.slug]
  );

  const previewOnStaging = useCallback(async ({ path, record }: StagingPreview) => {
    if (runningRef.current) return;
    const address = infoRef.current?.destinations?.staging;
    runningRef.current = "preview";
    setRunning("preview");
    setActiveTarget("staging");
    let id = "";
    let closed = false;
    const show = (state: PublishToast, actions?: ToastAction[]) => ({ ...publishToast(state), actions, onClose: () => { closed = true; } });
    id = toast.push(show({ kind: "preview-building" }));
    const finish = (state: PublishToast, actions?: ToastAction[]) => {
      if (closed) id = toast.push(show(state, actions));
      else toast.update(id, show(state, actions));
    };
    try {
      const result = await publishTargets({
        backend, checks, targets: ["staging"], reviewed: record ? [record] : [], scope: "preview",
        destinations: infoRef.current?.destinations, environments: infoRef.current?.environments, onProgress: () => {}
      });
      if (result.ok) {
        finish({ kind: "preview-ready" }, [{
          label: "Open preview", onClick: () => { window.open(new URL(path, address ?? undefined), "_blank", "noopener"); }
        }]);
      } else {
        const { reason, retry } = result;
        finish({ kind: "preview-failed", reason, unconfirmed: retry === null }, retry === null
          ? [{ label: "Check status", onClick: () => { toast.dismiss(id); void checkStatus("staging"); } }]
          : undefined);
      }
    } finally {
      void refresh();
      clearBusyNotice();
      runningRef.current = null;
      setActiveTarget(null);
      setRunning(null);
    }
  }, [backend, checkStatus, checks, clearBusyNotice, refresh, toast]);

  const value = useMemo<SitePublishingValue>(
    () => ({
      info,
      infoState,
      pendingCheck,
      checkStatus,
      checking,
      refresh,
      setInfo,
      running,
      stillBuilding,
      activeTarget,
      publish: (changes, targets, scope) => void run(targets, changes, scope),
      beforePublish: prepare,
      onScheduledPublish,
      rebuild: (targets) => targets ? void run(targets) : openReview("deployment"),
      previewOnStaging: (preview) => void previewOnStaging(preview),
      review,
      openReview,
      openItemReview: (item) => openReview("publish", { items: [item] }),
      closeReview
    }),
    [activeTarget, checking, checkStatus, closeReview, info, infoState, onScheduledPublish, openReview, pendingCheck, prepare, previewOnStaging, refresh, review, run, running, setInfo, stillBuilding]
  );

  return <SitePublishingContext.Provider value={value}>{children}</SitePublishingContext.Provider>;
}

export function useSitePublishing(): SitePublishingValue {
  const value = useContext(SitePublishingContext);
  if (!value) throw new Error("useSitePublishing must be used inside SitePublishingProvider");
  return value;
}
