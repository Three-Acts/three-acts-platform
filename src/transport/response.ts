export type ApiEnvelope<TData> =
  | { ok: true; data: TData }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

export type ApiRequestErrorKind = "network" | "timeout" | "aborted" | "token" | "unreadable" | "api";

/** API errors retain the service's HTTP status, error code and optional details. */
export class ApiRequestError extends Error {
  constructor(
    readonly kind: ApiRequestErrorKind,
    readonly code: string,
    message: string,
    readonly status?: number,
    readonly details?: unknown,
    /** `cause` holds the underlying failure, for logs. It is not wording for visitors. */
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "ApiRequestError";
  }
}

type ApiResponse = Pick<Response, "ok" | "status" | "json">;

/** A visitor can see this message, so what was wrong with the reply goes in `cause`. */
function unreadable(detail: string, status: number): ApiRequestError {
  return new ApiRequestError("unreadable", "unreadable_response", "The server sent a reply we couldn’t read. Try again in a moment.",
    status, undefined, { cause: new Error(detail) });
}

export async function readApiData<TData>(response: ApiResponse): Promise<TData> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw unreadable(`The API returned an unreadable response (${response.status}).`, response.status);
  }

  if (isRecord(payload)) {
    if (payload.ok === false && isRecord(payload.error) &&
        typeof payload.error.code === "string" && typeof payload.error.message === "string") {
      throw new ApiRequestError("api", payload.error.code, payload.error.message, response.status, payload.error.details);
    }
    if (payload.ok === true && "data" in payload) {
      if (!response.ok) throw new ApiRequestError("api", "request_failed", "API request failed.", response.status);
      return payload.data as TData;
    }
  }
  throw unreadable(`The API returned an invalid response envelope (${response.status}).`, response.status);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
