import { CmsError, removePhotoDetails } from "@three-acts/authoring/cms";

/**
 * The file as it may go public: a photo or video without its place, date,
 * device and names. Anything else comes back as it was. It runs before the
 * file leaves this device, so the original is never stored anywhere. A photo it
 * can't read is refused.
 */
export async function withoutPhotoDetails(file: File): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let clean: Uint8Array;
  try {
    clean = removePhotoDetails(bytes);
  } catch (error) {
    throw new CmsError("validation", (error as Error).message);
  }
  return clean === bytes ? file : new File([clean as Uint8Array<ArrayBuffer>], file.name, { type: file.type, lastModified: file.lastModified });
}
