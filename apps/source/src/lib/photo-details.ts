import { removePhotoDetails } from "@three-acts/authoring/cms";

/**
 * The file as it may go public: a photo or video without its place, date,
 * device and names. Anything else comes back as it was. It runs before the
 * file leaves this device, so the original is never stored anywhere.
 */
export async function withoutPhotoDetails(file: File): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const clean = removePhotoDetails(bytes);
  return clean === bytes ? file : new File([clean as Uint8Array<ArrayBuffer>], file.name, { type: file.type, lastModified: file.lastModified });
}
