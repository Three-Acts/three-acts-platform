import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import { ArrowSquareOutIcon, ArrowsClockwiseIcon, CopyIcon, DotsThreeIcon, DownloadIcon, FolderPlusIcon, UploadIcon, XIcon } from "@phosphor-icons/react";
import { ApiRequestError } from "@three-acts/sdk";
import { Menu } from "@base-ui/react/menu";
import { cn } from "../../lib/class-names";
import { formatDateTime } from "../../lib/format";
import { plural } from "../../lib/plural";
import { useCmsConnection } from "../../cms/backend-context";
import { canRetry, describeCmsError, describeUploadError } from "../../cms/errors";
import { useLiveChanges } from "../../hooks/use-live-changes";
import { createPrivateMediaClient } from "../../cms/private-media-client";
import { assetFileUrls } from "../../cms/types";
import type { CmsCollectionSummary, CmsRecord } from "../../cms/types";
import { assetEdits, type AssetEdit } from "./asset-edits";
import { prepareLibraryFile } from "./asset-uploads";
import { onLibraryUpload, reportFromClosedSite, trackLibraryUpload, uploadScreen } from "./library-uploads";
import { Bar, BareIconButton, Button, Checkbox, ConfirmDialog, DetailList, DetailRow, focusRing, FormField, iconButtonVariants, MenuPopup, NavItem, ScrollArea, Section, Select, Textarea, Tooltip, useToast } from "../atoms";
import { Toggle } from "../atoms/editor";
import * as SitePanel from "../site/site-panel";
import * as Toolbar from "../workspace/toolbar";
import { RecordResultCount, ViewOptions, type ViewOption } from "../workspace/record-filters";
import {
  assetFileProblem,
  assetKindOf,
  assetMeta,
  detailsMeta,
  formatBytes,
  mediaTypeOf,
  toAsset,
  typeLabel,
  viewAssets,
  type Asset,
  type AssetFilter,
  type AssetKind,
  type AssetSort
} from "./asset-files";
import { copyText } from "../../lib/copy-text";
import { ASSET_FOLDERS, folderAndInside, folderLabel, folderPath, moveAssets, TOP, toFolders, type AssetFolder, type FolderValues } from "./asset-folders";
import { AssetPreview, KindIcon, Thumbnail } from "./asset-preview";
import { AssetUsage, type OpenAssetUse } from "./asset-usage";
import { readDropped, type DroppedFile } from "./dropped-files";
import { useFolderDrag } from "./folder-drag";
import { DropPlace, FolderCard, FolderDialog, FolderMenu, FolderMenuItems, folderOptions, FolderTree, type FolderActions } from "./folder-parts";
import { describeUses } from "./asset-uses";
import { PrivateAssetsView } from "./private-assets-view";
import { useAssetUses } from "./use-asset-uses";

const KINDS: Array<{ id: AssetKind | "all"; label: string; title: string }> = [
  { id: "all", label: "All assets", title: "All assets" },
  { id: "image", label: "Images", title: "Images" },
  { id: "video", label: "Videos", title: "Videos" },
  { id: "audio", label: "Audio", title: "Audio" },
  { id: "document", label: "Files", title: "Files" }
];

const filterOptions: Array<ViewOption<AssetFilter>> = [
  { label: "All assets", value: "all" },
  { label: "Missing alt text", value: "missing-alt", description: "Images screen readers can’t describe." },
  { label: "Sensitive", value: "sensitive", description: "Blurred until someone clicks them." },
  { label: "Not used", value: "unused", description: "No page, item or redirect uses them." }
];

const sortOptions: Array<ViewOption<AssetSort>> = [
  { label: "Newest first", value: "uploaded-desc" },
  { label: "Oldest first", value: "uploaded-asc" },
  { label: "Name A–Z", value: "name-asc" },
  { label: "Largest first", value: "size-desc" }
];

/** A file on its way in: a card in the grid until it's an asset, or until a failed one is retried or let go. */
type PendingUpload = {
  key: string;
  file: File;
  failed: boolean;
  folder: string;
  create: () => Promise<CmsRecord>;
  retry?: { label: string; onClick: () => void };
};

/**
 * The site's files: the Assets panel (kinds with counts, then folders), the
 * grid with search, filter and sort. All assets shows the folders and the files
 * outside them; searching or filtering looks through the folders too. Select for bulk download and delete, uploads by
 * button or drop, and the open asset's details beside the grid.
 */
export function AssetsView({ collection, initialRecordId, onOpenRecord }: { collection: CmsCollectionSummary; initialRecordId?: string; onOpenRecord: OpenAssetUse }) {
  const { apiFetch, backend, site } = useCmsConnection();
  const { data } = backend;
  const edits = useMemo(() => assetEdits(data, collection.id), [data, collection.id]);
  const changes = useSyncExternalStore(edits.subscribe, edits.snapshot, edits.snapshot);
  const toast = useToast();
  const privateClient = useMemo(() => backend.name === "rest" ? createPrivateMediaClient(apiFetch) : null, [apiFetch, backend.name]);
  const [showPrivate, setShowPrivate] = useState(false);
  const [privateAvailable, setPrivateAvailable] = useState(false);
  const [records, setRecords] = useState<CmsRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [folderRecords, setFolderRecords] = useState<CmsRecord[] | null>(null);
  const [folderId, setFolderId] = useState(TOP);
  const [folderDialog, setFolderDialog] = useState<{ folder?: AssetFolder; parent: string; moving?: Asset[] } | null>(null);
  const [removingFolder, setRemovingFolder] = useState<AssetFolder | null>(null);
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set());
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AssetFilter>("all");
  const [sort, setSort] = useState<AssetSort>("uploaded-desc");
  const [openId, setOpenId] = useState<string | null>(initialRecordId ?? null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const selectionNotice = useRef<string | null>(null);
  const selectionVersion = useRef(0);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [dragging, setDragging] = useState(false);
  const [deleting, setDeleting] = useState<Asset[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  // Files that arrived while this view was open, including ones an earlier visit started.
  const arrived = useRef(new Map<string, CmsRecord>());
  useEffect(() => onLibraryUpload<CmsRecord>(data, (record) => {
    arrived.current.set(record.id, record);
    setRecords((current) => current && [record, ...current.filter(({ id }) => id !== record.id)]);
  }), [data]);

  useEffect(() => {
    let active = true;
    data.listRecords(collection.id)
      .then(({ records: loaded }) => {
        if (!active) return;
        // A list read before a file landed doesn't have it yet.
        const listed = new Set(loaded.map(({ id }) => id));
        const all = [...[...arrived.current.values()].filter(({ id }) => !listed.has(id)).reverse(), ...loaded];
        edits.refresh(all);
        setRecords(all);
      })
      .catch((error: unknown) => {
        if (active) setLoadError(describeCmsError(error));
      });
    // Without them every file still shows, and there is nothing to put files in.
    data.listRecords(ASSET_FOLDERS).then(({ records: loaded }) => { if (active) setFolderRecords(loaded); }, () => undefined);
    return () => { active = false; };
  }, [attempt, collection.id, data, edits]);

  const shownRecords = useRef(records);
  useEffect(() => {
    shownRecords.current = records;
  });
  useLiveChanges(collection.id, async () => {
    if (!records || removing) return false;
    const [{ records: latest }, latestFolders] = await Promise.all([
      data.listRecords(collection.id),
      folderRecords ? data.listRecords(ASSET_FOLDERS).then((result) => result.records) : null
    ]);
    // A file arrived or was deleted here meanwhile.
    if (shownRecords.current !== records) return false;
    // All of these are in the list by now. One that isn't was deleted elsewhere.
    arrived.current.clear();
    edits.refresh(latest);
    setRecords(latest);
    // A folder made here meanwhile isn't in this list. The next change brings the rest.
    if (latestFolders) setFolderRecords((current) => current === folderRecords ? latestFolders : current);
    return true;
  });

  useEffect(() => {
    if (!privateClient) return;
    const controller = new AbortController();
    void privateClient.available(controller.signal).then((available) => {
      if (!controller.signal.aborted) setPrivateAvailable(available);
    }).catch((error: unknown) => {
      // A configured integration can explain its error in the private view.
      if (!controller.signal.aborted && error instanceof ApiRequestError && error.code === "private_media_unconfigured") {
        setPrivateAvailable(true);
      }
    });
    return () => controller.abort();
  }, [privateClient]);

  const assets = useMemo(() => (records ?? []).map((record) => toAsset(changes.get(record.id)?.record ?? record)), [records, changes]);
  const counts = useMemo(() => {
    const byKind = { all: assets.length, image: 0, video: 0, audio: 0, document: 0 };
    for (const asset of assets) byKind[asset.kind] += 1;
    return byKind;
  }, [assets]);
  const { lookup: everyUse, retry: checkUsesAgain } = useAssetUses(filter === "unused" ? assets : []);
  const used = useMemo(() => filter === "unused" && everyUse?.complete ? new Set(everyUse.uses.map(({ assetUrl }) => assetUrl)) : undefined, [everyUse, filter]);
  const folders = useMemo(() => toFolders(folderRecords ?? []), [folderRecords]);
  const folder = folders.find(({ id }) => id === folderId);
  const here = folder ? folderId : TOP;
  // A file whose folder is gone is at the top.
  const inFolders = useMemo(() => {
    const known = new Set(folders.map(({ id }) => id));
    const within = new Map<string, Asset[]>(folders.map(({ id }) => [id, []]));
    const top: Asset[] = [];
    const direct = new Map<string, Asset[]>([[TOP, top]]);
    for (const asset of assets) {
      const at = known.has(asset.folder) ? asset.folder : TOP;
      if (at === TOP) { top.push(asset); continue; }
      direct.set(at, [...direct.get(at) ?? [], asset]);
      for (const { id } of folderPath(folders, at)) within.get(id)!.push(asset);
    }
    return { direct, within };
  }, [assets, folders]);
  const folderCounts = useMemo(() => new Map([...inFolders.within].map(([id, files]) => [id, files.length])), [inFolders]);
  // Looking for something goes through the folders inside too. Otherwise each folder shows only its own files.
  const looking = Boolean(query.trim()) || filter !== "all" || kind !== "all";
  const reach = useMemo(() => looking
    ? here === TOP ? assets : inFolders.within.get(here) ?? []
    : inFolders.direct.get(here) ?? [], [assets, here, inFolders, looking]);
  const shownFolders = looking ? [] : folders.filter(({ parent }) => parent === here);
  const shown = useMemo(() => viewAssets(reach, { filter, kind, query, sort, used }), [reach, filter, kind, query, sort, used]);
  const total = kind === "all" ? reach.length : counts[kind];
  const pendingEdit = openId ? changes.get(openId) : undefined;
  const open = assets.find((asset) => asset.id === openId)
    ?? (pendingEdit && pendingEdit.status !== "saved" ? toAsset(pendingEdit.record) : null);
  const title = folder?.name ?? KINDS.find((entry) => entry.id === kind)?.title ?? "All assets";
  // Files on their way in follow the view too: the panel's kind and the search. A filter hides them (they have no alt text or flags yet).
  const shownPending = pending.filter(({ file, folder: into }) =>
    filter === "all"
    && (looking && here === TOP || into === here)
    && (kind === "all" || assetKindOf(mediaTypeOf(file.type, file.name)) === kind)
    && (!query.trim() || file.name.toLowerCase().includes(query.trim().toLowerCase()))
  );

  // --- Uploads -------------------------------------------------------------

  async function upload(files: File[]) {
    await uploadInto(files.map((file) => ({ file, folder: here })));
  }

  /** Folders dropped from a computer arrive as folders here, next to or inside the ones with the same names. */
  async function uploadDropped(dropped: DroppedFile[]) {
    if (!dropped.length) return;
    if (!folderRecords) return upload(dropped.map(({ file }) => file));
    let known = folders;
    const files: Array<{ file: File; folder: string }> = [];
    try {
      for (const { file, folders: names } of dropped) {
        // A file that can't be sent doesn't leave an empty folder behind.
        let parent = here;
        for (const name of assetFileProblem(file) ? [] : names) {
          let match = known.find((entry) => entry.parent === parent && entry.name.toLowerCase() === name.trim().toLowerCase());
          if (!match) {
            const record = await data.createRecord(ASSET_FOLDERS, { name, parent, color: "" });
            setFolderRecords((current) => [...current ?? [], record]);
            match = toFolders([...known.map((entry) => entry.record), record]).find(({ id }) => id === record.id)!;
            known = [...known, match];
          }
          parent = match.id;
        }
        files.push({ file, folder: parent });
      }
    } catch (error) {
      toast.push({ tone: "error", emphasis: "tinted", title: "The folder wasn’t uploaded", description: describeCmsError(error) });
      return;
    }
    await uploadInto(files);
  }

  async function uploadInto(chosen: Array<{ file: File; folder: string }>) {
    const files = chosen.map(({ file }) => file);
    const unsendable = files.flatMap((file) => assetFileProblem(file) ?? []);
    if (unsendable.length > 0) {
      toast.push({ tone: "warning", emphasis: "tinted", title: unsendable.length === 1 ? "That file wasn’t uploaded." : `${unsendable.length} files weren’t uploaded.`, description: unsendable.join(" "), duration: 8000 });
    }
    const sendable = chosen.filter(({ file }) => !assetFileProblem(file));
    if (sendable.length === 0) return;

    await send(sendable.map(({ file, folder: into }) => {
      const { create } = prepareLibraryFile(backend, collection.id, file);
      return { key: crypto.randomUUID(), file, folder: into, failed: false, create: () => create(into) };
    }));
  }

  async function send(batch: PendingUpload[]) {
    const sender = uploadScreen();
    setPending((current) => [...batch, ...current]);
    const progress = (done: number) => ({
      tone: "loading" as const,
      title: `Uploading ${plural(batch.length, "file")}…`,
      description: `${done} of ${batch.length} done. You can keep working.`
    });
    const toastId = toast.push(progress(0));
    let done = 0;
    const failures: Array<{ upload: PendingUpload; error: unknown }> = [];

    await Promise.all(batch.map(async (item) => {
      try {
        // The open view adds the record (onLibraryUpload), even if it isn't this one.
        await trackLibraryUpload(data, item.create);
        setPending((current) => current.filter(({ key }) => key !== item.key));
      } catch (error) {
        failures.push({ upload: item, error });
        setPending((current) => current.map((entry) => (entry.key === item.key ? { ...entry, failed: true } : entry)));
      } finally {
        done += 1;
        toast.update(toastId, progress(done));
      }
    }));

    if (failures.length === 0) {
      toast.update(toastId, { tone: "success", title: batch.length === 1 ? `${batch[0].file.name} uploaded` : `${plural(batch.length, "file")} uploaded`, duration: 4000 });
      return;
    }
    const uploaded = batch.length - failures.length;
    const failedNames = failures.length === 1 ? failures[0].upload.file.name : plural(failures.length, "file");
    const siteName = site?.name ?? "the other site";
    if (reportFromClosedSite(sender, {
      title: `${failedNames} didn’t upload to ${siteName}`,
      description: describeUploadError(failures[0].error),
      elsewhere: `Open ${siteName} to upload ${failures.length === 1 ? "it" : "them"} again.`
    })) return;
    const retryable = failures.filter(({ error }) => canRetry(error));
    const retryKeys = new Set(retryable.map(({ upload: item }) => item.key));
    const failedKeys = new Set(failures.map(({ upload: item }) => item.key));
    const letGo = () => setPending((current) => current.filter(({ key }) => !failedKeys.has(key)));
    let retried = false;
    const retry = {
      label: retryable.length === 1 ? "Try again" : `Retry ${plural(retryable.length, "file")}`,
      onClick: () => {
        if (retried) return;
        retried = true;
        toast.dismiss(toastId);
        // Refused files can't be sent again, so their cards go.
        letGo();
        void send(retryable.map(({ upload: item }) => ({ ...item, key: crypto.randomUUID(), failed: false })));
      }
    };
    // Keep a keyboard path next to the file, independent of toast focus.
    setPending((current) => current.map((item) => retryKeys.has(item.key) ? { ...item, retry } : item));
    toast.update(toastId, {
      tone: "error",
      emphasis: "tinted",
      title: `${failedNames} didn’t upload`,
      description: `${describeUploadError(failures[0].error)}${uploaded > 0 ? ` The other ${plural(uploaded, "file")} ${uploaded === 1 ? "is" : "are"} uploaded.` : ""}`,
      actions: retryable.length ? [retry] : undefined,
      onClose: letGo
    });
  }

  function chooseFiles() {
    fileInput.current?.click();
  }

  // Counting enters and leaves keeps the drop zone up while the pointer crosses the cards.
  const dropHandlers = {
    onDragEnter: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (records === null) return;
      if (!event.dataTransfer.types.includes("Files")) return;
      readDropped(event.dataTransfer).then(uploadDropped, () =>
        toast.push({ tone: "error", emphasis: "tinted", title: "Those files couldn’t be read", description: "Check that they are still on this computer, then drop them again." }));
    }
  };

  // --- Folders ---------------------------------------------------------------

  async function saveFolder(values: FolderValues, { folder: changed, moving: files }: { folder?: AssetFolder; moving?: Asset[] }): Promise<string | undefined> {
    try {
      const saved = changed
        ? await data.saveRecord(ASSET_FOLDERS, { ...changed.record, values: { ...changed.record.values, ...values } }, { expectedModifiedAt: changed.record.modifiedAt })
        : await data.createRecord(ASSET_FOLDERS, values);
      setFolderRecords((current) => [...(current ?? []).filter(({ id }) => id !== saved.id), saved]);
      if (files) void move(files, saved.id, values.name);
    } catch (error) {
      return describeCmsError(error);
    }
  }

  /** `onProgress` hears how many are done. */
  async function putAssets(files: Asset[], into: string, onProgress?: (done: number) => void) {
    const ids = files.map(({ id }) => id);
    let done = 0;
    setMoving((current) => new Set([...current, ...ids]));
    try {
      await moveAssets({
        apiFetch, backend, collectionId: collection.id, records: files.map(({ record }) => record), folder: into,
        onMoved: (saved) => {
          const byId = new Map(saved.map((record) => [record.id, record]));
          edits.refresh(saved);
          for (const [id, record] of byId) if (arrived.current.has(id)) arrived.current.set(id, record);
          setRecords((current) => current?.map((record) => byId.get(record.id) ?? record) ?? current);
          done += saved.length;
          onProgress?.(done);
        }
      });
    } finally {
      setMoving((current) => new Set([...current].filter((id) => !ids.includes(id))));
    }
  }

  async function move(files: Asset[], into: string, name = folderLabel(folders, into)) {
    const going = files.filter((asset) => asset.folder !== into && !moving.has(asset.id));
    if (!going.length) return;
    if (going.some(({ id }) => busy(id))) {
      toast.push({ tone: "warning", emphasis: "tinted", title: "Wait until these files are saved, then move them.", duration: 5000 });
      return;
    }
    const what = going.length === 1 ? going[0].name : plural(going.length, "file");
    let done = 0;
    const progress = () => ({
      tone: "loading" as const,
      title: into === TOP ? `Moving ${what} to All assets…` : `Moving ${what} to ${name}…`,
      description: going.length > 1 ? `${done} of ${going.length} moved` : undefined
    });
    const notice = toast.push(progress());
    clearSelectionNotice();
    try {
      await putAssets(going, into, (count) => { done = count; toast.update(notice, progress()); });
      const gone = new Set(going.map(({ id }) => id));
      setSelected((current) => {
        const left = [...current ?? []].filter((id) => !gone.has(id));
        return left.length ? new Set(left) : null;
      });
      toast.update(notice, { tone: "success", title: into === TOP ? `${what} moved out of ${going.length === 1 ? "its folder" : "their folders"}` : `${what} moved to ${name}`, duration: 3500 });
    } catch (error) {
      toast.update(notice, {
        tone: "error",
        emphasis: "tinted",
        title: going.length === 1 ? `${what} wasn’t moved` : `${going.length - done} of ${plural(going.length, "file")} weren’t moved`,
        description: describeCmsError(error)
      });
      // Another person's change may be why it was refused.
      setAttempt((value) => value + 1);
    }
  }

  /** What is in the folder goes up one level first, so nothing is ever lost with it. */
  async function removeFolder(target: AssetFolder) {
    const files = inFolders.direct.get(target.id) ?? [];
    const progress = (done: number) => ({
      tone: "loading" as const,
      title: `Removing ${target.name}…`,
      description: files.length ? `${done} of ${plural(files.length, "file")} moved out` : undefined
    });
    const notice = toast.push(progress(0));
    try {
      if (files.length) await putAssets(files, target.parent, (done) => toast.update(notice, progress(done)));
      for (const child of folders.filter(({ parent }) => parent === target.id)) {
        const saved = await data.saveRecord(ASSET_FOLDERS, { ...child.record, values: { ...child.record.values, parent: target.parent } }, { expectedModifiedAt: child.record.modifiedAt });
        setFolderRecords((current) => current?.map((record) => record.id === saved.id ? saved : record) ?? current);
      }
      await data.deleteRecord(ASSET_FOLDERS, target.id);
      setFolderRecords((current) => current?.filter(({ id }) => id !== target.id) ?? current);
      setFolderId((current) => current === target.id ? target.parent : current);
      toast.update(notice, { tone: "success", title: `Removed ${target.name}`, duration: 3500 });
    } catch (error) {
      toast.update(notice, { tone: "error", emphasis: "tinted", title: `${target.name} wasn’t removed`, description: describeCmsError(error) });
      setAttempt((value) => value + 1);
    }
  }

  const folderActions: FolderActions = {
    open: (id) => go({ folder: id }),
    create: (parent) => setFolderDialog({ parent }),
    edit: (target) => setFolderDialog({ folder: target, parent: target.parent }),
    remove: setRemovingFolder
  };

  const drag = useFolderDrag({
    label: (what) => {
      if ("folder" in what) return folders.find(({ id }) => id === what.folder)?.name ?? "Folder";
      return what.assets.length === 1 ? assets.find(({ id }) => id === what.assets[0])?.name ?? "1 file" : plural(what.assets.length, "file");
    },
    accepts: (what, into) => {
      if (!folderRecords || removing) return false;
      if ("assets" in what) return assets.some(({ id, folder: from }) => what.assets.includes(id) && from !== into && !moving.has(id));
      return folders.some(({ id, parent }) => id === what.folder && parent !== into) && !folderAndInside(folders, what.folder).has(into);
    },
    drop: (what, into) => {
      if ("assets" in what) return void move(assets.filter(({ id }) => what.assets.includes(id)), into);
      const target = folders.find(({ id }) => id === what.folder);
      if (!target) return;
      void saveFolder({ name: target.name, color: target.color, parent: into }, { folder: target }).then((problem) => {
        if (problem) toast.push({ tone: "error", emphasis: "tinted", title: `${target.name} wasn’t moved`, description: problem });
      });
    }
  });

  // --- Details, selection, delete --------------------------------------------

  // The server confirms whether this site's build can follow replacements.
  function replace(asset: Asset, file: File, usedIn: number) {
    const problem = assetFileProblem(file);
    if (problem) {
      toast.push({ tone: "warning", emphasis: "tinted", title: "That file wasn’t uploaded.", description: problem, duration: 8000 });
      return;
    }
    void edits.save(asset.record, {}, {
      prepare: prepareLibraryFile(backend, collection.id, file).prepare,
      onSaved: saved => toast.push({
        tone: "success",
        title: `Replaced with ${file.name}`,
        description: saved.publishStatus === "queued_to_publish"
          ? "Image replacement queued. Publish to update the website."
          : usedIn > 0 ? `The old file is still used in ${plural(usedIn, "place")}. Choose the replacement in the affected items to update them.` : undefined,
        duration: usedIn > 0 || saved.publishStatus === "queued_to_publish" ? 8000 : 4000
      })
    });
  }

  function clearSelectionNotice() {
    selectionVersion.current += 1;
    if (selectionNotice.current) toast.dismiss(selectionNotice.current);
    selectionNotice.current = null;
  }

  function toggleSelected(id: string) {
    if (removing) return;
    clearSelectionNotice();
    setSelected((current) => {
      const next = new Set(current ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function confirmDelete(targets: Asset[]) {
    if (removing) return;
    clearSelectionNotice();
    const version = selectionVersion.current;
    setRemoving(true);
    // Every delete rechecks the site's references. Limit concurrent scans.
    const results: PromiseSettledResult<void>[] = [];
    for (let index = 0; index < targets.length; index += 4) {
      const batch = targets.slice(index, index + 4);
      results.push(...await Promise.allSettled(batch.map(asset => data.deleteRecord(collection.id, asset.id))));
    }
    const deleted = new Set(targets.filter((_, index) => results[index].status === "fulfilled").map(({ id }) => id));
    edits.forget(deleted);
    for (const id of deleted) arrived.current.delete(id);
    setRecords((current) => current?.filter(({ id }) => !deleted.has(id)) ?? current);
    setOpenId((current) => current && deleted.has(current) ? null : current);
    const failed = targets.filter(({ id }) => !deleted.has(id));
    setSelected((current) => current !== selected ? current : current && failed.length
      ? new Set(failed.map(({ id }) => id))
      : null);
    setRemoving(false);
    if (!failed.length) {
      toast.push({
        tone: "success",
        title: deleted.size === 1 ? `Deleted ${targets[0].name}` : `Deleted ${plural(deleted.size, "asset")}`,
        // The API keeps the stored files until the next publish is live (collectDeletedFiles).
        description: "Unused files are removed after the next publish goes live.",
        duration: 4000
      });
    } else {
      const firstError = results.find((result): result is PromiseRejectedResult => result.status === "rejected")?.reason;
      const stillSelected = selected && selectionVersion.current === version;
      const notice = toast.push({
        tone: "error",
        emphasis: "tinted",
        title: failed.length === 1 ? `${failed[0].name} wasn’t deleted` : `${plural(failed.length, "asset")} weren’t deleted`,
        description: `${stillSelected ? "Still selected. " : ""}${describeCmsError(firstError)}`
      });
      if (stillSelected) selectionNotice.current = notice;
    }
  }

  const selectedAssets = selected ? shown.filter(({ id }) => selected.has(id)) : [];
  const unresolved = [...changes.values()].find(({ status, record }) => (status === "failed" || status === "conflict") && (selected || record.id !== openId));
  const busy = (id: string) => changes.has(id) && changes.get(id)?.status !== "saved";
  const selectedPending = selectedAssets.some(({ id }) => busy(id));

  async function discard(id: string) {
    if (await edits.discard(id) !== "removed") return;
    setRecords((current) => current?.filter((record) => record.id !== id) ?? current);
    setOpenId((current) => current === id ? null : current);
    toast.push({ tone: "info", title: "This asset was removed from the library", duration: 5000 });
  }

  function go(place: { kind: AssetKind | "all" | "private" } | { folder: string }) {
    const next = "kind" in place ? place.kind : "all";
    const into = "folder" in place ? place.folder : TOP;
    if (next === kind && into === here && !showPrivate) return;
    clearSelectionNotice();
    if (selectedAssets.length) selectionNotice.current = toast.push({ tone: "info", title: "Selection cleared", duration: 3500 });
    setSelected(selected && next !== "private" ? new Set() : null);
    setOpenId(null);
    setShowPrivate(next === "private");
    if (next === "private") return;
    setKind(next);
    setFolderId(into);
  }

  let body: ReactNode;
  if (loadError) {
    body = <CenteredMessage action={<Button onClick={() => { setLoadError(undefined); setAttempt((value) => value + 1); }}>Try again</Button>} description={loadError} title="Assets didn’t load" />;
  } else if (records === null) {
    body = <CenteredMessage title="Loading assets…" />;
  } else if (dragging) {
    body = <DropZone onBrowse={chooseFiles} />;
  } else if (assets.length === 0 && pending.length === 0) {
    body = <CenteredMessage description="Upload files here to reuse them on this site. Files you upload inside an item appear here once it’s saved." title="No assets yet" />;
  } else if (filter === "unused" && !used) {
    body = everyUse
      ? <CenteredMessage action={<Button onClick={checkUsesAgain}>Try again</Button>} description={everyUse.problem ?? "Some pages and items couldn’t be read."} title="Couldn’t check where files are used" />
      : <CenteredMessage title="Checking where files are used…" />;
  } else if (folder && !looking && !shown.length && !shownPending.length && !shownFolders.length) {
    body = <CenteredMessage action={<Button onClick={chooseFiles}><UploadIcon aria-hidden="true" size={13} />Upload</Button>} description="Drag files here from your computer, or onto this folder from another one." title="This folder is empty" />;
  } else if (shown.length === 0 && shownPending.length === 0 && shownFolders.length === 0) {
    body = query.trim()
      ? (
        <CenteredMessage
          action={<Button onClick={() => setQuery("")}>Clear search</Button>}
          description={`Try another name, or clear the search to see all ${plural(total, "asset")}.`}
          title={`No assets match “${query.trim()}”`}
        />
      )
      : <CenteredMessage description="Nothing here matches the filter." title={folder ? "No assets" : `No ${title.toLowerCase()}`} />;
  } else {
    body = (
      <ScrollArea className="min-h-0 flex-1">
        {shownFolders.length ? (
          <ul aria-label="Folders" className={cn(gridClass, "pb-0")}>
            {shownFolders.map((entry) => (
              <FolderCard actions={folderActions} drag={drag} folder={entry} folders={folders} inside={inFolders.within.get(entry.id) ?? []} key={entry.id} />
            ))}
          </ul>
        ) : null}
        <ul aria-label={title} className={gridClass}>
          {shownPending.map((item) => <PendingCard item={item} key={item.key} />)}
          {shown.map((asset) => (
            <li
              aria-busy={moving.has(asset.id) || undefined}
              className={cn("group/asset relative transition-opacity", moving.has(asset.id) && "opacity-50")}
              data-asset-id={asset.id}
              key={asset.id}
              onPointerDown={(event) => drag.press(event, { assets: selected?.has(asset.id) ? selectedAssets.map(({ id }) => id) : [asset.id] })}
            >
              <AssetCard
                asset={asset}
                current={!selected && asset.id === openId}
                onActivate={() => (selected ? toggleSelected(asset.id) : setOpenId(asset.id === openId ? null : asset.id))}
                selected={selected ? selected.has(asset.id) : undefined}
              />
              {/* A pointer shortcut into Select mode; the toolbar's Select is the keyboard path. */}
              <Checkbox
                ariaLabel={`Select ${asset.name}`}
                checked={selected?.has(asset.id) ?? false}
                className={cn("absolute left-2 top-2", selected?.has(asset.id) ? null : "opacity-0 group-hover/asset:opacity-100 pointer-coarse:hidden")}
                onChange={() => toggleSelected(asset.id)}
                tabIndex={-1}
              />
            </li>
          ))}
        </ul>
      </ScrollArea>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <SitePanel.Root title="Assets">
        <SitePanel.List>
          {KINDS.map((entry) => {
            const row = (
              <NavItem active={!showPrivate && !folder && kind === entry.id} count={records ? counts[entry.id] : undefined} key={entry.id} onSelect={() => go({ kind: entry.id })}>
                {entry.label}
              </NavItem>
            );
            return entry.id === "all" ? <DropPlace folder={TOP} key={entry.id}>{row}</DropPlace> : row;
          })}
          {privateAvailable ? <NavItem active={showPrivate} onSelect={() => go({ kind: "private" })}>Private files</NavItem> : null}
        </SitePanel.List>
        {folderRecords ? (
          <div className="mt-3 space-y-0.5 border-t border-cms-line pt-3">
            <FolderTree actions={folderActions} counts={folderCounts} current={showPrivate ? TOP : here} drag={drag} folders={folders} />
            <NavItem onSelect={() => { if (showPrivate) go({ folder: TOP }); folderActions.create(showPrivate ? TOP : here); }}>
              <span className="flex items-center gap-1.5">
                <FolderPlusIcon aria-hidden="true" className="shrink-0" size={14} />
                New folder
              </span>
            </NavItem>
          </div>
        ) : null}
      </SitePanel.Root>

      {showPrivate && privateClient ? <PrivateAssetsView client={privateClient} /> : <>
      <section aria-label={title} className="relative flex min-h-0 min-w-0 flex-1 flex-col" {...dropHandlers}>
        <Toolbar.Root kind="assets" title={title}>
          {selected ? (
            <>
              <Toolbar.SelectionTitle count={selectedAssets.length} />
              <Toolbar.Actions>
                <Button disabled={selectedAssets.length === 0} onClick={() => selectedAssets.forEach(download)}>
                  <DownloadIcon aria-hidden="true" size={13} />
                  Download
                </Button>
                {folderRecords ? (
                  <Menu.Root>
                    <Menu.Trigger disabled={removing || !selectedAssets.length || selectedPending} render={<Button />}>Move to</Menu.Trigger>
                    <MenuPopup className="max-w-80 min-w-46">
                      <FolderMenuItems
                        folders={folders}
                        onCreate={() => setFolderDialog({ parent: here, moving: selectedAssets })}
                        onPick={(into) => void move(selectedAssets, into)}
                      />
                    </MenuPopup>
                  </Menu.Root>
                ) : null}
                <Toolbar.DeleteSelected disabled={removing || !selectedAssets.length || selectedPending} onClick={() => setDeleting(selectedAssets)} />
                <Toolbar.CancelSelection onClick={() => { clearSelectionNotice(); setSelected(null); }} />
              </Toolbar.Actions>
            </>
          ) : (
            <>
              {folder ? (
                <div className="flex min-w-0 items-center gap-1">
                  <nav aria-label="Folder path" className="flex min-w-0 items-center gap-1 text-title text-cms-subtle">
                    {[{ id: TOP, name: "All assets" }, ...folderPath(folders, folder.parent)].map(({ id, name }) => (
                      <div className="flex min-w-0 items-center gap-1" key={id}>
                        <DropPlace folder={id}>
                          <button className={cn("block max-w-full truncate rounded-cms-sm hover:text-cms-text", focusRing)} onClick={() => go({ folder: id })} type="button">{name}</button>
                        </DropPlace>
                        <span aria-hidden="true">/</span>
                      </div>
                    ))}
                  </nav>
                  <Toolbar.Title>{title}</Toolbar.Title>
                  <Menu.Root>
                    <Menu.Trigger aria-label={`${folder.name} folder`} render={<BareIconButton />}><DotsThreeIcon aria-hidden="true" size={15} /></Menu.Trigger>
                    <MenuPopup align="start" className="w-52"><FolderMenu actions={folderActions} folder={folder} /></MenuPopup>
                  </Menu.Root>
                </div>
              ) : <Toolbar.Title>{title}</Toolbar.Title>}
              <Toolbar.Actions>
                <Toolbar.Search aria-label="Search assets" onChange={setQuery} placeholder="Search assets…" value={query} />
                <ViewOptions<AssetFilter, AssetSort>
                  filter={{ label: "Show", options: filterOptions, value: filter, defaultValue: "all", onChange: setFilter }}
                  sort={{ label: "Sort by", options: sortOptions, value: sort, defaultValue: "uploaded-desc", onChange: setSort }}
                />
                <Toolbar.StartSelection disabled={shown.length === 0 || removing} onClick={() => setSelected(new Set())} />
                <Button disabled={records === null} onClick={chooseFiles} variant="primary">
                  <UploadIcon aria-hidden="true" size={13} />
                  Upload
                </Button>
              </Toolbar.Actions>
            </>
          )}
        </Toolbar.Root>
        {unresolved && !selected ? (
          <div className="flex items-center justify-between gap-2 border-b border-cms-line px-4 py-2 text-ui">
            <span className="truncate text-cms-danger" role="alert">Unsaved changes to {toAsset(unresolved.record).name}</span>
            <Button onClick={() => setOpenId(unresolved.record.id)}>Review changes</Button>
          </div>
        ) : null}
        <input
          className="sr-only"
          hidden
          multiple
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            void upload(files);
          }}
          ref={fileInput}
          tabIndex={-1}
          type="file"
        />
        {body}
        <footer className="flex h-7 shrink-0 items-center border-t border-cms-line px-3">
          {records === null
            ? null
            : selected
              ? <span className="truncate text-ui tabular-nums text-cms-muted" role="status">
                  {removing ? "Deleting…" : `${selectedAssets.length} of ${shown.length} selected`}
                  {selectedPending ? " · Finish saving these files before deleting." : null}
                </span>
              : <>
                  {shownFolders.length ? <span className="text-ui tabular-nums text-cms-muted">{plural(shownFolders.length, "folder")},&nbsp;</span> : null}
                  <RecordResultCount count={shown.length} noun={shownFolders.length || folder ? "file" : "asset"} total={total} />
                </>}
        </footer>
      </section>

      {open && !selected ? (
        <AssetDetails
          asset={open}
          edit={changes.get(open.id)}
          folders={folderRecords ? folders : undefined}
          key={open.id}
          onClose={() => {
            const tile = document.querySelector<HTMLElement>(`[data-asset-id="${CSS.escape(open.id)}"] button`);
            setOpenId(null);
            requestAnimationFrame(() => tile?.focus());
          }}
          onDelete={() => setDeleting([open])}
          onDiscard={() => void discard(open.id)}
          onOpenRecord={onOpenRecord}
          onReplace={(file, usedIn) => replace(open, file, usedIn)}
          onRetry={() => void edits.retry(open.id)}
          onSave={(values) => void edits.save(open.record, values)}
          removing={removing}
        />
      ) : null}

      {drag.badge}
      {folderDialog ? (
        <FolderDialog
          folder={folderDialog.folder}
          folders={folders}
          onClose={() => setFolderDialog(null)}
          onSave={(values) => saveFolder(values, folderDialog)}
          parent={folderDialog.parent}
        />
      ) : null}
      <ConfirmDialog
        confirmLabel="Remove folder"
        description={`What is in it moves to ${removingFolder && folderLabel(folders, removingFolder.parent) || "All assets"}. No files are deleted.`}
        onConfirm={() => { if (removingFolder) void removeFolder(removingFolder); }}
        onOpenChange={(opened) => { if (!opened) setRemovingFolder(null); }}
        open={removingFolder !== null}
        title={`Remove ${removingFolder?.name ?? "folder"}?`}
      />

      {deleting ? (
        <DeleteAssets
          assets={deleting}
          onClose={() => setDeleting(null)}
          onConfirm={() => void confirmDelete(deleting)}
        />
      ) : null}
      </>}
    </div>
  );
}

function download(asset: Asset) {
  const link = document.createElement("a");
  link.href = asset.url;
  link.download = asset.name;
  link.rel = "noreferrer";
  link.target = "_blank";
  link.click();
}

const gridClass = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2 p-4";

const cardClass = "group relative grid w-full overflow-hidden rounded-cms border bg-cms-surface text-left transition-colors";

function AssetCard({ asset, current, onActivate, selected }: { asset: Asset; current: boolean; onActivate: () => void; selected: boolean | undefined }) {
  const selecting = selected !== undefined;
  return (
    <button
      aria-current={current ? "true" : undefined}
      aria-pressed={selecting ? selected : undefined}
      className={cn(cardClass, current || selected ? "border-cms-accent" : "border-cms-line-strong hover:border-cms-track", focusRing)}
      onClick={onActivate}
      type="button"
    >
      <Thumbnail asset={asset} className="h-28 border-b border-cms-line" key={asset.url} />
      <span className="grid min-w-0 gap-0.5 px-3 py-2">
        <span className="truncate text-ui text-cms-text">{asset.name}</span>
        <span className="truncate text-micro text-cms-subtle">{assetMeta(asset) || " "}</span>
      </span>
    </button>
  );
}

function PendingCard({ item }: { item: PendingUpload }) {
  const kind = assetKindOf(mediaTypeOf(item.file.type, item.file.name));
  return (
    <li>
      <div className={cn(cardClass, item.failed ? "border-cms-danger" : "border-cms-line-strong")}>
        <div className="grid h-28 place-items-center border-b border-cms-line bg-cms-raised text-cms-subtle">
          {item.retry
            ? <Button aria-label={`${item.retry.label} · ${item.file.name}`} onClick={item.retry.onClick}>{item.retry.label}</Button>
            : <KindIcon kind={kind} mediaType={item.file.type} />}
        </div>
        <span className="grid min-w-0 gap-0.5 px-3 py-2">
          <span className="truncate text-ui text-cms-muted">{item.file.name}</span>
          <span className={cn("truncate text-micro", item.failed ? "text-cms-danger" : "text-cms-subtle")} role="status">{item.failed ? "Upload failed" : "Uploading…"}</span>
        </span>
      </div>
    </li>
  );
}

function CenteredMessage({ action, description, title }: { action?: ReactNode; description?: string; title: string }) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center p-8 text-center">
      <div className="grid max-w-90 justify-items-center gap-1.5">
        <p className={cn("m-0 text-ui", description ? "font-medium text-cms-text" : "text-cms-subtle")}>{title}</p>
        {description ? <p className="m-0 text-ui leading-5 text-cms-subtle">{description}</p> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

function DropZone({ onBrowse }: { onBrowse: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 p-4">
      {/* The whole zone browses; the button inside is its keyboard stop and bubbles here. */}
      <div className="grid flex-1 cursor-pointer place-items-center rounded-cms-lg border border-dashed border-cms-accent bg-cms-raised text-center" onClick={onBrowse}>
        <div className="grid justify-items-center gap-1">
          <UploadIcon aria-hidden="true" className="mb-1 text-cms-muted" size={16} />
          <p className="m-0 text-ui font-medium text-cms-text">Drop files to upload to Assets</p>
          <p className="m-0 text-ui text-cms-subtle">or click to browse for a file</p>
          <Button className="mt-2" variant="ghost">
            <UploadIcon aria-hidden="true" size={13} />
            Browse files
          </Button>
        </div>
      </div>
    </div>
  );
}

const licenseOptions = [
  { label: "Owned", value: "owned" },
  { label: "Licensed", value: "licensed" },
  { label: "Creative Commons", value: "creative_commons" },
  { label: "Unknown", value: "unknown" }
];

type AssetDetailsProps = {
  asset: Asset;
  edit?: AssetEdit;
  /** Left out when they couldn't be read. */
  folders?: AssetFolder[];
  removing: boolean;
  onClose: () => void;
  onDelete: () => void;
  onDiscard: () => void;
  onOpenRecord: OpenAssetUse;
  onReplace: (file: File, usedIn: number) => void;
  onRetry: () => void;
  onSave: (values: CmsRecord["values"]) => void;
};

function AssetDetails({ asset, onOpenRecord, edit, folders, removing, onClose, onDelete, onDiscard, onReplace, onRetry, onSave }: AssetDetailsProps) {
  const toast = useToast();
  const replaceInput = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState<string | null>(null);
  const locked = removing || edit?.status === "reloading";
  const { lookup, retry } = useAssetUses([asset]);
  const uses = lookup?.uses.filter(use => use.assetUrl === asset.url) ?? [];
  const replacingDisabled = locked || edit?.replacing || Boolean(edit?.message) || !lookup?.complete;
  const facts: Array<[string, string]> = [
    ["Type", typeLabel(asset)],
    ...(asset.width > 0 && asset.height > 0 ? [["Dimensions", `${asset.width} × ${asset.height}`] as [string, string]] : []),
    ...(asset.size > 0 ? [["Size", formatBytes(asset.size)] as [string, string]] : []),
    ["Uploaded", formatDateTime(asset.uploadedAt ?? "") || "—"]
  ];

  function saveAlt() {
    if (alt !== null && alt !== asset.alt) onSave({ altText: alt });
    setAlt(null);
  }

  return (
    <aside aria-label={`${asset.name} details`} className="flex w-80 shrink-0 flex-col border-l border-cms-line-strong bg-cms-bg">
      <Bar
        end={
          <div className="flex items-center gap-0.5">
            <Tooltip content="Copy link">
              <BareIconButton
                aria-label="Copy link"
                onClick={() => {
                  const link = new URL(asset.url, window.location.href).toString();
                  void copyText(link).then((copied) => toast.push(copied
                    ? { tone: "success", title: "Link copied", duration: 2500 }
                    : { tone: "error", title: "Couldn’t copy the link", description: "Open the file in a new tab and copy its address." }));
                }}
              >
                <CopyIcon aria-hidden="true" size={13} />
              </BareIconButton>
            </Tooltip>
            <Tooltip content="Open in a new tab">
              {/* A link, not a button: it opens the file. Styled as the bare icon button beside it. */}
              <a aria-label="Open in a new tab" className={iconButtonVariants({ tone: "bare", size: "sm" })} href={asset.url} rel="noreferrer" target="_blank">
                <ArrowSquareOutIcon aria-hidden="true" size={13} />
              </a>
            </Tooltip>
            <Tooltip content="Close">
              <BareIconButton aria-label="Close details" onClick={onClose}>
                <XIcon aria-hidden="true" size={13} />
              </BareIconButton>
            </Tooltip>
          </div>
        }
        render={<header />}
        start={
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="m-0 text-ui font-medium text-cms-text">Asset</h2>
            <span className="truncate text-micro text-cms-subtle" role="status">
              {edit?.status === "saving" ? edit.replacing ? "Replacing…" : "Saving…" : edit?.status === "reloading" ? "Reloading…" : edit?.status === "saved" ? "Saved" : ""}
            </span>
          </div>
        }
      />
      <ScrollArea className="min-h-0 flex-1" viewportClassName="p-3">
        {edit?.message ? (
          <div className="mb-3 grid gap-2 rounded-cms border border-cms-danger-line bg-cms-danger-surface p-2">
            <p className="m-0 text-ui leading-5 text-cms-text" role="alert">
              {edit.status === "conflict" ? null : edit.replacing ? "Couldn’t confirm the replacement. " : "Couldn’t confirm the save. "}{edit.message}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {edit.status === "failed" ? <Button onClick={onRetry}>Try again</Button> : null}
              <Button onClick={onDiscard} variant="ghost">Discard and reload</Button>
            </div>
          </div>
        ) : null}
        <AssetPreview asset={asset} key={asset.url} />
        <div className="mb-4 mt-3 grid gap-0.5">
          <p className="m-0 break-all text-ui font-medium text-cms-text">{asset.name}</p>
          <p className="m-0 text-micro text-cms-subtle">{detailsMeta(asset)}</p>
        </div>
        {asset.kind === "image" ? (
          <FormField description="Describe the image for screen readers." label="Alt text">
            <Textarea
              className="field-sizing-content min-h-14 resize-none"
              disabled={locked}
              onBlur={saveAlt}
              onChange={(event) => setAlt(event.target.value.replace(/\n/g, " "))}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                saveAlt();
              }}
              placeholder="What the image shows"
              rows={2}
              value={alt ?? asset.alt}
            />
          </FormField>
        ) : null}
        {folders ? (
          <FormField label="Folder">
            <Select disabled={locked} onValueChange={(into) => onSave({ folder: into })} options={folderOptions(folders)} value={folders.some(({ id }) => id === asset.folder) ? asset.folder : TOP} />
          </FormField>
        ) : null}
        <FormField label="Licence">
          <Select disabled={locked} onValueChange={(license) => onSave({ license })} options={licenseOptions} value={asset.license || "unknown"} />
        </FormField>
        <FormField description="Blurred until someone clicks it." inline label="Sensitive">
          <Toggle checked={asset.sensitive} disabled={locked} onChange={(sensitive) => onSave({ sensitive })} />
        </FormField>

        <Section className="mt-4" inset={false} level={3} title="File">
          <DetailList className="tabular-nums" layout="compact">
            {facts.map(([label, value]) => (
              <DetailRow key={label} label={label}>
                {value}
              </DetailRow>
            ))}
          </DetailList>
        </Section>

        <AssetUsage asset={asset} lookup={lookup} onOpen={onOpenRecord} retry={retry} />
      </ScrollArea>
      <Bar
        edge="top"
        end={<Toolbar.DeleteSelected disabled={locked || (edit && edit.status !== "saved")} onClick={onDelete} />}
        render={<footer />}
        start={
          <div className="flex items-center gap-1.5">
            <Button disabled={replacingDisabled} onClick={() => replaceInput.current?.click()}>
              <ArrowsClockwiseIcon aria-hidden="true" size={13} />
              Replace
            </Button>
            <input
              disabled={replacingDisabled}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file && !replacingDisabled) onReplace(file, uses.length);
              }}
              ref={replaceInput}
              tabIndex={-1}
              type="file"
            />
            <Button onClick={() => download(asset)}>
              <DownloadIcon aria-hidden="true" size={13} />
              Download
            </Button>
          </div>
        }
      />
    </aside>
  );
}

function DeleteAssets({ assets, onClose, onConfirm }: { assets: Asset[]; onClose: () => void; onConfirm: () => void }) {
  const { lookup, retry } = useAssetUses(assets);
  const uses = lookup?.uses ?? [];
  const many = assets.length > 1;
  const message = lookup === null
    ? "Checking current and previous files in content and on staging…"
    : !lookup.complete
      ? lookup.problem ?? "Some uses couldn’t be checked. Check again before deleting."
      : uses.length
        ? `Still in use by ${describeUses(uses).toLowerCase()}. Remove those references first.${uses.some(use => use.live) ? " Publish the updated live items." : ""}${uses.some(use => use.snapshot === "staging") ? " Publish the changes to staging." : ""}${many ? " To delete other assets, cancel and deselect the ones in use." : ""}`
        : "Unused files, including earlier versions, are removed after the next publish goes live. This can’t be undone.";
  return (
    <ConfirmDialog
      confirmDisabled={!lookup?.complete || uses.length > 0}
      confirmLabel={many ? `Delete ${plural(assets.length, "asset")}` : "Delete asset"}
      description={message}
      onConfirm={onConfirm}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      open
      title={many ? `Delete ${plural(assets.length, "asset")}?` : `Delete ${assets[0].name}?`}
    >
      {lookup && !lookup.complete ? <Button className="mb-3" onClick={retry}>Check again</Button> : null}
      {many ? (
        <ul aria-label="Selected assets" className="mb-4 grid max-h-[32dvh] list-none gap-1 overflow-y-auto rounded-cms border border-cms-line bg-cms-surface p-2 text-ui">
          {assets.map((asset) => (
            <li className="flex items-baseline justify-between gap-2" key={asset.id}>
              <span className="min-w-0 wrap-anywhere">{asset.name}</span>
              {assetFileUrls(asset.record.values).some((url) => uses.some((use) => use.assetUrl === url))
                ? <span className="shrink-0 text-micro text-cms-draft">In use</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}
