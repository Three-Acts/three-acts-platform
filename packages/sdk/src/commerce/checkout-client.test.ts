import assert from "node:assert/strict";
import { test } from "node:test";
import { getCheckoutStatus, startCheckout } from "./checkout-client.js";
import type { ApiFetch } from "../auth/client.js";
import type { CheckoutRequest } from "./api-contract.js";

test("hosted checkout start and polling keep the caller's idempotency key and request scope", async () => {
  const signal = AbortSignal.timeout(1000);
  const idempotencyKey = "1a7d47cb-4bcc-4847-abab-735d1198c386";
  const options = { idempotencyKey, signal };
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const response = { payment: { attemptId: "attempt", status: "pending" as const } };
  const apiFetch: ApiFetch = async <T>(path: `/${string}`, init?: RequestInit) => {
    calls.push({ path, init });
    return response as T;
  };
  const input: CheckoutRequest = {
    lines: [{ slug: "ticket", quantity: 1 }],
    customer: { name: "Ali", email: "ali@example.com" },
    shipping: { name: "Ali", address: "1 Long St", city: "Cape Town", postalCode: "8001", country: "ZA", method: "collection" },
    paymentMethod: "card"
  };

  assert.equal(await startCheckout(apiFetch, input, options), response);
  assert.equal(await getCheckoutStatus(apiFetch, "attempt&other=yes", options), response);
  assert.deepEqual(calls, [
    {
      path: "/shop/checkout",
      init: { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input), signal }
    },
    {
      path: "/shop/checkout/status?attempt=attempt%26other%3Dyes",
      init: { headers: { "Idempotency-Key": idempotencyKey }, signal }
    }
  ]);
});
