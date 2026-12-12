import { formsApiPaths, type SubmitFormRequest } from "./api-contract.js";
import type { SubmitFormResponse } from "./models.js";

export type ApiFetch = <TData>(path: `/${string}`, init?: RequestInit) => Promise<TData>;

export type FormAttempt = {
  /** True if the original JSON, including any configured revision, is unchanged. */
  matches: (input: SubmitFormRequest) => boolean;
  /** Resend the exact original request with the same idempotency key. */
  submit: () => Promise<SubmitFormResponse>;
};

export function createFormAttempt(apiFetch: ApiFetch, input: SubmitFormRequest, key: string = crypto.randomUUID()): FormAttempt {
  const body = JSON.stringify(input);
  let pending: Promise<SubmitFormResponse> | undefined;
  return {
    matches: (candidate) => JSON.stringify(candidate) === body,
    submit: () => pending ??= apiFetch<SubmitFormResponse>(formsApiPaths.submit(), {
      method: "POST", credentials: "omit", headers: { "Idempotency-Key": key }, body
    }).finally(() => { pending = undefined; })
  };
}
