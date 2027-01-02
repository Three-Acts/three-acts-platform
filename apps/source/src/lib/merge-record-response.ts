import type { CmsRecord, CmsRecordValue } from "../cms/types";

/** Merge an authoritative response without overwriting edits made in flight. */
export function mergeRecordResponse(start: CmsRecord, current: CmsRecord, saved: CmsRecord, options: { preserveConcurrentStatus?: boolean } = {}): CmsRecord {
  const values: Record<string, CmsRecordValue> = { ...saved.values };
  for (const key of new Set([...Object.keys(start.values), ...Object.keys(current.values)])) {
    if (current.values[key] !== start.values[key]) values[key] = current.values[key];
  }
  return {
    ...saved,
    publishStatus: options.preserveConcurrentStatus === false || current.publishStatus === start.publishStatus ? saved.publishStatus : current.publishStatus,
    values
  };
}

/**
 * Moves edits that aren't saved yet onto a newer stored copy, so two people can work on one item.
 * Null when both changed the same field: the save then asks which one to keep.
 */
export function rebaseEdits(saved: CmsRecord, current: CmsRecord, latest: CmsRecord): CmsRecord | null {
  const changed = (a: unknown, b: unknown) => (a ?? null) !== (b ?? null);
  const values: Record<string, CmsRecordValue> = { ...latest.values };
  for (const key of new Set([...Object.keys(saved.values), ...Object.keys(current.values)])) {
    if (!changed(current.values[key], saved.values[key])) continue;
    if (changed(latest.values[key], saved.values[key]) && changed(latest.values[key], current.values[key])) return null;
    values[key] = current.values[key];
  }
  const statuses = [current, latest].map(({ publishStatus }) => publishStatus).filter((status) => status !== saved.publishStatus);
  if (new Set(statuses).size > 1) return null;
  return { ...latest, publishStatus: statuses[0] ?? saved.publishStatus, values };
}
