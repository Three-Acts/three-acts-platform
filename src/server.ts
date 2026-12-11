import { absoluteApiUrl, websiteHeaders, type WebsiteIdentity } from "./scope.js";
import { createApiClient, type ApiClientOptions } from "./transport/api-client.js";

export type ServerClientOptions = WebsiteIdentity & {
  /** Absolute API base URL, including `/api` for the default deployment. */
  baseUrl: string;
  /** Bearer for the current user request, where the API route requires one. */
  getAuthToken?: ApiClientOptions["getAuthToken"];
  timeoutMs?: number;
};

/** Create a client per request. The SDK does not persist or share the caller's bearer. */
export function createServerApiClient(options: ServerClientOptions) {
  websiteHeaders(options);
  absoluteApiUrl(options.baseUrl);
  return createApiClient({
    ...options,
    fetch: (input, init) => fetch(input, { ...init, credentials: "omit", cache: "no-store" })
  });
}
