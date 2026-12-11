import type { ApiFetch } from "../auth/client.js";
import { shopApiPaths, type CheckoutRequest, type CheckoutResult, type HostedCheckoutResponse } from "./api-contract.js";

export type CheckoutAttemptOptions = {
  /** Reuse this key when retrying the same checkout request. */
  idempotencyKey: string;
  signal?: AbortSignal;
};

export function startCheckout(apiFetch: ApiFetch, input: CheckoutRequest, options: CheckoutAttemptOptions): Promise<CheckoutResult> {
  return apiFetch<CheckoutResult>(shopApiPaths.checkout(), {
    method: "POST",
    headers: { "Idempotency-Key": options.idempotencyKey },
    body: JSON.stringify(input),
    signal: options.signal
  });
}

export function getCheckoutStatus(apiFetch: ApiFetch, attemptId: string, options: CheckoutAttemptOptions): Promise<HostedCheckoutResponse> {
  return apiFetch<HostedCheckoutResponse>(shopApiPaths.checkoutStatus(attemptId), {
    headers: { "Idempotency-Key": options.idempotencyKey },
    signal: options.signal
  });
}
