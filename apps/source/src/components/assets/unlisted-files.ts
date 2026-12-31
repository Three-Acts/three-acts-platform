import type { ApiFetch } from "@three-acts/sdk/auth";
import type { AddedUnlistedFiles, UnlistedFiles } from "../../cms/types";

const path = "/cms/media/unlisted";

/** Files uploaded inside items before every upload was added to Assets. Only a site administrator can ask. */
export const countUnlistedFiles = (apiFetch: ApiFetch, signal: AbortSignal) => apiFetch<UnlistedFiles>(path, { signal });

/** Adds them a batch at a time, so a large site doesn't time out. Returns how many were added. */
export async function addUnlistedFiles(apiFetch: ApiFetch, onProgress: (added: number) => void): Promise<number> {
  for (let total = 0; ;) {
    const { added, remaining } = await apiFetch<AddedUnlistedFiles>(path, { method: "POST" });
    total += added;
    if (!added || !remaining) return total;
    onProgress(total);
  }
}
