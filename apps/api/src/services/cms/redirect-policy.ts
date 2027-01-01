import { awayOwner, type CmsRecord } from "../../domains/cms-schema/index.js";

/** Rules made for one item: after a new slug, or for a page that came off the website. */
export function isLinkedRedirect(collectionId: string, values: CmsRecord["values"]) {
  return collectionId === "redirect-rules" && lockedPaths(values).length > 0;
}

/** The item decides these. Where an unpublished page's visitors go is the editor's to change. */
export function lockedPaths(values: CmsRecord["values"]): readonly string[] {
  if (awayOwner(values.ruleId)) return ["sourcePath"];
  return String(values.ruleId).startsWith("slug:") ? ["sourcePath", "targetUrl"] : [];
}
