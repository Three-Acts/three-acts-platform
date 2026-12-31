import { assetFileUrls, CmsError, type CmsCollection, type CmsRecord } from "../../domains/cms-schema/index.js";
import { fileLinks, fileUrl } from "./asset-uses.js";
import { contentTypeFor } from "./content-types.js";
import { getBlobStore, getDataStore } from "./resolve-store.js";
import { siteCollectionRegistry } from "./site-registry.js";
import type { CmsBlobStore, StoredBlob, BlobFile } from "./store.js";

type Values = CmsRecord["values"];

export const MEDIA_LIBRARY = "media-library";
const FORM_SUBMISSIONS = "form-submissions";
const STAT_CONCURRENCY = 8;
const uuid = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/;

/** Where every upload is filed. Undefined for a site without Assets. */
export function libraryCollection(): CmsCollection | undefined {
  return siteCollectionRegistry().find(({ id }) => id === MEDIA_LIBRARY);
}

/** The blob store, or null where none is configured: then there's no stored file of ours. */
export function optionalBlobStore(): CmsBlobStore | null {
  try {
    return getBlobStore();
  } catch {
    return null;
  }
}

/** A stored file's place. Null for outside links. */
export function locateFile(blobs: CmsBlobStore, url: string): StoredBlob | null {
  return blobs.locate(fileUrl(url));
}

export const blobKey = ({ bucket, path }: StoredBlob) => `${bucket}\n${path}`;

const assetKeys = (blobs: CmsBlobStore, { values }: CmsRecord) => assetFileUrls(values).flatMap(url => {
  const blob = locateFile(blobs, url);
  return blob ? [blobKey(blob)] : [];
});

/** The stored files the library uses, by place. One that an asset still uses is never deleted. */
export async function libraryFileKeys(blobs: CmsBlobStore): Promise<Set<string>> {
  const library = libraryCollection();
  if (!library) return new Set();
  const { records, total } = await getDataStore().listRecords(library, {});
  if (records.length < total) throw new CmsError("unavailable", "Some assets could not be checked. Try again.");
  return new Set(records.flatMap(record => assetKeys(blobs, record)));
}

type FileDetails = { fileName?: string; contentType?: string; alt?: string; width?: number; height?: number };

/** What the content itself says about its files: a storage key keeps only a simplified name. Fields hold JSON inside JSON. */
function readDetails(value: unknown, details: Map<string, FileDetails>): void {
  if (typeof value === "string") {
    if (!/^\s*[[{]/.test(value)) return;
    try { value = JSON.parse(value); } catch { return; }
  }
  if (!value || typeof value !== "object") return;
  const { src, href, fileName, contentType, alt, width, height } = value as Record<string, unknown>;
  const url = typeof src === "string" ? src : href;
  if (typeof url === "string") {
    const known = details.get(fileUrl(url));
    const text = (found: unknown, before?: string) => before || (typeof found === "string" ? found.trim() : "") || undefined;
    const number = (found: unknown, before?: number) => before ?? (typeof found === "number" && found > 0 ? found : undefined);
    details.set(fileUrl(url), {
      fileName: text(fileName, known?.fileName), contentType: text(contentType, known?.contentType), alt: text(alt, known?.alt),
      width: number(width, known?.width), height: number(height, known?.height)
    });
  }
  for (const child of Object.values(value)) readDetails(child, details);
}

/** The readable part of a storage key, without the upload's ID. */
function nameFromPath(path: string): string {
  const name = path.split("/").at(-1)!;
  return name.replace(new RegExp(`^${uuid.source}-|[-_]${uuid.source}(?=\\.|$)`), "") || name;
}

export type NewAsset = { id?: string; url: string; values: Values };

/** Describes stored files as Assets entries. A file that never arrived is left out. */
async function describeAssets(blobs: CmsBlobStore, files: { url: string; blob: StoredBlob }[], rows: Values[], license: (url: string) => string): Promise<NewAsset[]> {
  if (!files.length || !blobs.stat) return [];
  const details = new Map<string, FileDetails>();
  for (const values of rows) readDetails(values, details);
  const library = libraryCollection()!;
  const assets: NewAsset[] = [];
  for (let start = 0; start < files.length; start += STAT_CONCURRENCY) {
    assets.push(...(await Promise.all(files.slice(start, start + STAT_CONCURRENCY).map(async ({ url, blob }): Promise<NewAsset[]> => {
      const stored = await blobs.stat!(blob);
      if (!stored) return [];
      const known = details.get(url) ?? {};
      const assetName = known.fileName ?? nameFromPath(blob.path);
      const generic = stored.contentType === "application/octet-stream";
      // One upload has one ID, so two saves at once can't file it twice.
      const id = blob.path.split("/").slice(-2).join("/").match(uuid)?.[0];
      const free = id && !await getDataStore().getRecord(library, id);
      return [{
        ...(free && { id }),
        url,
        values: {
          assetName,
          altText: known.alt ?? "",
          license: license(url),
          sensitive: false,
          file: url,
          fileType: (!generic && stored.contentType) || known.contentType || contentTypeFor(assetName) || stored.contentType || "",
          fileSize: stored.size,
          width: known.width ?? 0,
          height: known.height ?? 0,
          uploadedAt: stored.modifiedAt
        }
      }];
    }))).flat());
  }
  return assets;
}

/** This site's own files that these values use, each once. */
function ownFiles(blobs: CmsBlobStore, rows: Values[]) {
  const files = new Map<string, { url: string; blob: StoredBlob }>();
  for (const url of fileLinks(rows)) {
    const blob = locateFile(blobs, url);
    if (blob && !files.has(blobKey(blob))) files.set(blobKey(blob), { url, blob });
  }
  return files;
}

/**
 * The files these saved values use, and an entry for each one that isn't in
 * Assets yet. Visitors' attachments belong to their submission and stay out.
 */
export async function filesToAdd(collection: CmsCollection, rows: Values[]): Promise<{ urls: string[]; assets: NewAsset[] }> {
  const library = libraryCollection();
  const blobs = library && collection.id !== MEDIA_LIBRARY && collection.id !== FORM_SUBMISSIONS ? optionalBlobStore() : null;
  const files = blobs ? ownFiles(blobs, rows) : new Map();
  if (!library || !blobs || !files.size) return { urls: [], assets: [] };
  const urls = [...files.values()].map(({ url }) => url);

  // Most files are found by their upload's ID, which spares autosave a read of the whole library.
  await Promise.all([...files].map(async ([key, { blob }]) => {
    const id = blob.path.match(uuid)?.[0];
    const asset = id ? await getDataStore().getRecord(library, id) : null;
    if (asset && assetKeys(blobs, asset).includes(key)) files.delete(key);
  }));
  if (files.size) for (const key of await libraryFileKeys(blobs)) files.delete(key);
  if (!files.size) return { urls, assets: [] };
  const fresh = new Set((await getDataStore().listFileDeletions({ urls })).map(({ url }) => url));
  return { urls, assets: await describeAssets(blobs, [...files.values()], rows, url => fresh.has(url) ? "owned" : "unknown") };
}

/** Everything the site's content holds, working and live. */
async function siteContent(): Promise<{ content: Values[]; submissions: Values[] }> {
  const content: Values[] = [];
  const submissions: Values[] = [];
  for (const collection of siteCollectionRegistry()) {
    if (collection.id === MEDIA_LIBRARY) continue;
    // A shared inbox has no file field, so it isn't read.
    if (collection.id === FORM_SUBMISSIONS && !collection.fields.some(({ key }) => key === "attachment")) continue;
    const { records, total } = await getDataStore().listRecords(collection, {});
    if (records.length < total) throw new CmsError("unavailable", "Some content could not be checked. Try again.");
    for (const { values, liveValues } of records) {
      if (collection.id === FORM_SUBMISSIONS) submissions.push({ attachment: values.attachment });
      else content.push(values, ...(liveValues ? [liveValues] : []));
    }
  }
  return { content, submissions };
}

/**
 * Stored files that Assets doesn't show: uploaded inside an item before every
 * upload was filed here. `unused` ones aren't in any content either. Leaves out
 * visitors' attachments, uploads still waiting for a save and deleted files.
 */
export async function unlistedFiles() {
  const blobs = libraryCollection() ? optionalBlobStore() : null;
  if (!blobs?.list) return { files: [] as BlobFile[], unused: 0, describe: async () => [] as NewAsset[] };
  const [stored, held, queue, { content, submissions }] = await Promise.all([
    blobs.list(), libraryFileKeys(blobs), getDataStore().listFileDeletions(), siteContent()
  ]);
  const skip = new Set([...held, ...ownFiles(blobs, submissions).keys()]);
  const queued = new Set(queue.map(({ url }) => url));
  const files = stored
    .filter(file => !skip.has(blobKey(file)) && !queued.has(file.url) && !/(?:^|\/)form_submissions\//.test(file.path))
    .sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt) || a.path.localeCompare(b.path));
  const used = ownFiles(blobs, content);
  return {
    files,
    unused: files.filter(file => !used.has(blobKey(file))).length,
    describe: (batch: BlobFile[]) => describeAssets(blobs, batch.map(file => ({ url: file.url, blob: file })), content, () => "unknown")
  };
}
