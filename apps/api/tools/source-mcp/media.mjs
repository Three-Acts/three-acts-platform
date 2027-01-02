import { z } from "zod";
import { cms, confirm, id, modified, site, SourceError } from "./client.mjs";
import { save, update } from "./content.mjs";

const file = {
  ...site, fileName: z.string().min(1).max(255).regex(/^[^/\\]+$/), contentType: z.string().min(1).max(127),
  data: z.base64().min(4).max(139810136).describe("Raw base64, without a data URL prefix. Up to 100 MiB with direct storage.")
};

/** `clean` takes the place, device and names out of a photo. A direct upload doesn't pass through the API, which does the same. */
export async function upload(request, a, clean = bytes => bytes) {
  const path = cms + "/collections/media-library/assets/file";
  let bytes;
  try {
    bytes = Buffer.from(clean(Buffer.from(a.data, "base64")));
  } catch (error) {
    throw new SourceError("photo_unreadable", error.message);
  }
  const metadata = { fileName: a.fileName, contentType: a.contentType, size: bytes.length };
  const prepared = await request(a, path, "POST", { mode: "prepare", ...metadata });
  if (prepared.mode === "bridge") return request(a, path, "POST", { ...metadata, data: bytes.toString("base64") });
  const url = new URL(prepared.uploadUrl);
  if (prepared.mode !== "direct" || url.protocol !== "https:" || url.username || url.password || url.port ||
    !url.hostname.endsWith(".r2.cloudflarestorage.com")) {
    throw new SourceError("upload_destination", "Unexpected signed upload destination.");
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(prepared.headers)) {
    if (["content-type", "content-disposition", "cache-control", "if-none-match"].includes(key.toLowerCase())) headers.set(key, value);
  }
  const sent = await fetch(url, { method: "PUT", headers, body: bytes, redirect: "error", signal: AbortSignal.timeout(120000) });
  if (!sent.ok) throw new SourceError("upload_failed", "Storage rejected the upload.", sent.status);
  return prepared.asset;
}

async function fileValues(request, a, clean) {
  const asset = await upload(request, a, clean);
  if (!asset?.url) throw new SourceError("upload_failed", "Missing uploaded file URL.");
  return { file: asset.url, fileSize: asset.size, fileType: a.contentType, uploadedAt: new Date().toISOString() };
}

export function media({ read, create, change, request, clean }) {
  read("get_asset_uses", "Find where files of the media library are used, in saved and live content, before replacing or deleting them.",
    { ...site, recordIds: z.array(id).min(1).max(100) }, a => request(a, cms + "/media/uses", "POST", { ids: a.recordIds }));
  create("upload_asset", "Upload a public media file and register it in the library. Never upload secrets.",
    { ...file, assetName: z.string().min(1), altText: z.string().optional(), folder: id.optional().describe("The ID of a folder from list_items of asset-folders."), ...confirm },
    async a => save(request, a, "media-library", { assetName: a.assetName, altText: a.altText, folder: a.folder, ...await fileValues(request, a, clean) }));
  change("move_assets", "Put media files in a folder, to arrange the library. Addresses stay the same and nothing needs publishing. " +
    "Folders are items of the asset-folders collection: make them with create_item (name, parent, color).",
    { ...site, recordIds: z.array(id).min(1).max(1000), folder: z.union([id, z.literal("")]).describe("A folder's ID, or an empty string for the top of Assets.") },
    async a => {
      const { records } = await request(a, cms + "/media/move", "POST", { ids: a.recordIds, folder: a.folder });
      return records.map(({ id, values, modifiedAt }) => ({ id, name: values.assetName, folder: values.folder, modifiedAt }));
    });
  change("replace_asset", "Upload a replacement while retaining previous file history.",
    { ...file, recordId: id, expectedModifiedAt: modified, ...confirm },
    async a => update(request, a, "media-library", await fileValues(request, a, clean)));

  // A download link opens the file for anyone who has it, so it stays inside Source.
  const files = cms + "/media/private";
  const fileId = z.string().max(300).regex(/^\d{13}-[0-9a-f-]{36}\.[A-Za-z0-9_-]{1,240}$/);
  read("list_private_files", "List a website's private files, newest first. Continue with nextCursor. They are opened in Source.", { ...site, cursor: fileId.optional() },
    a => request(a, files, "GET", undefined, { cursor: a.cursor }));
  create("upload_private_file", "Store a file of up to 3 MiB that only the website's administrators can open.",
    { ...site, fileName: file.fileName, data: z.base64().min(4).max(4194304).describe("Raw base64, without a data URL prefix."), ...confirm },
    a => request(a, files, "POST", { name: a.fileName, size: Buffer.from(a.data, "base64").length, data: a.data }));
  change("delete_private_file", "Delete a private file for good.", { ...site, fileId, ...confirm }, a => request(a, files + "/" + a.fileId, "DELETE"));
}
