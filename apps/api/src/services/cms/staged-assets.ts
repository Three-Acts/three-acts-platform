import { requireAvailableFiles } from "./asset-uses.js";
import { contentTypeFor } from "./content-types.js";
import { mentionsUpload, uploadId } from "./site-buckets.js";
import { CmsError, type CmsCollection, type CmsRecord } from "../../domains/cms-schema/index.js";
import { getBlobStore, getDataStore } from "./resolve-store.js";
import { isStagedUpload, type QueuedFileDeletion } from "./store.js";

// Future requests are ineligible for cleanup until a publish *after* that time
// has gone live.
const GRACE_MS = 24 * 60 * 60_000;

export async function stageAsset(url: string): Promise<void> {
  await getDataStore().queueFileDeletions([url], new Date(Date.now() + GRACE_MS).toISOString());
}

function receipt(file: unknown) {
  if (typeof file !== "string") return;
  const url = file.replace(/[?#].*$/, "");
  const id = uploadId(url);
  if (id && getBlobStore().locate(url)) return { id, url };
}

async function pending(url: string): Promise<QueuedFileDeletion | undefined> {
  const [entry] = await getDataStore().listFileDeletions({ url, limit: 1 });
  if (entry && isStagedUpload(entry)) return entry;
}

function expired(): never {
  throw new CmsError("validation", "This upload is no longer pending. Choose the file again.");
}

export async function replacementReceipt(file: unknown) {
  const upload = receipt(file);
  if (upload) return await pending(upload.url) ?? expired();
}

/** What the content itself says about a file. Fields hold JSON inside JSON. */
function describe(value: unknown, id: string): Record<string, unknown> | undefined {
  if (typeof value === "string") {
    if (!value.includes(id) || !/^\s*[[{]/.test(value)) return;
    try { value = JSON.parse(value); } catch { return; }
  }
  if (!value || typeof value !== "object") return;
  const found = value as Record<string, unknown>;
  if ([found.src, found.href].some(url => typeof url === "string" && url.includes(id))) return found;
  for (const child of Object.values(found)) {
    const inside = describe(child, id);
    if (inside) return inside;
  }
}

/** The uploads these saved records use that aren't in Assets yet, each with its entry for Assets. */
export async function savedUploads(records: CmsRecord[]) {
  const saved = JSON.stringify(records.map(({ values }) => values)).replace(/\\+\//g, "/");
  if (!/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/.test(saved)) return [];
  return (await getDataStore().listFileDeletions()).flatMap(entry => {
    const id = isStagedUpload(entry) && uploadId(entry.url);
    if (!id || !mentionsUpload(saved, id)) return [];
    const known = records.map(({ values }) => describe(values, id)).find(Boolean) ?? {};
    const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
    return [{ entry, id, values: {
      // An address alone keeps only a simplified name.
      assetName: text(known.fileName) || entry.url.split("/").at(-1)!.replace("_" + id, ""),
      altText: text(known.alt), license: "owned", sensitive: false, file: entry.url, fileType: text(known.contentType) || contentTypeFor(entry.url),
      fileSize: Number(known.size) || 0, width: Number(known.width) || 0, height: Number(known.height) || 0,
      uploadedAt: new Date().toISOString()
    } }];
  });
}

/** A failed acknowledgement is safe. The collector checks references again. */
export async function confirmAsset(...entries: QueuedFileDeletion[]): Promise<void> {
  await getDataStore().dropFileDeletions(entries).catch((error: unknown) => console.error("[cms] could not clear the staged upload", error));
}

/** The site's primary key serialises overlapping POSTs, even across API instances. */
export async function createLibraryAsset(collection: CmsCollection, values: CmsRecord["values"]): Promise<CmsRecord> {
  const store = getDataStore();
  const upload = receipt(values.file);
  const row = { publishStatus: "not_published" as const, values };
  if (!upload) {
    await requireAvailableFiles([values]);
    return (await store.insertRecords(collection, [row]))[0];
  }
  const { id, url } = upload;
  const entry = await pending(url);
  if (entry) {
    try {
      const [saved] = await store.insertRecords(collection, [{ ...row, id }]);
      await confirmAsset(entry);
      return saved;
    } catch (error) {
      // A competing request may have committed while this one was running.
      const existing = await store.getRecord(collection, id);
      if (existing && existing.values.file === values.file) return existing;
      throw error;
    }
  }
  const existing = await store.getRecord(collection, id);
  if (existing && existing.values.file === values.file) return existing;
  if (existing) throw new CmsError("conflict", "The file has since been replaced.");
  return expired();
}
