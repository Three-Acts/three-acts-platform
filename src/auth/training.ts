import { authApiPaths, type TrainingResource, type TrainingResponse } from "./api-contract.js";
import type { ApiFetch } from "./client.js";

/** Use an authenticated website transport. Each view or download checks current site access. */
export async function readTrainingResource(apiFetch: ApiFetch, resource: TrainingResource, options?: { signal?: AbortSignal }): Promise<string> {
  const result = await apiFetch<TrainingResponse>(authApiPaths.training(resource), {
    cache: "no-store",
    signal: options?.signal
  });
  if (result?.resource !== resource || typeof result.text !== "string" || !result.text.trim()) {
    throw new Error("The training resource could not be read.");
  }
  return result.text;
}
