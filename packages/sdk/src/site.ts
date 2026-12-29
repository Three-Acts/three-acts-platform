import { authApiPaths, clearRejectedSession, createAuthClient, readTrainingResource, saveAccountProfile, websiteSessionStore } from "./auth/index.js";
import type { AccountResponse, KeyValueStorage, TrainingResource, UpdateAccountRequest } from "./auth/index.js";
import { shopApiPaths } from "./commerce/api-contract.js";
import type {
  CheckoutRequest, CheckoutResponse, ListOrdersResponse, ListProductReviewsResponse, ListProductsResponse,
  OrderResponse, ProductResponse, ProductReviewResponse, QuoteRequest, QuoteResponse, SubmitReviewRequest,
  ValidateDiscountRequest, ValidateDiscountResponse
} from "./commerce/api-contract.js";
import { getCheckoutStatus, startCheckout, type CheckoutAttemptOptions } from "./commerce/checkout-client.js";
import { formsApiPaths, type SubmitFormRequest } from "./forms/api-contract.js";
import type { BookingAvailability } from "./forms/bookings.js";
import { createFormAttempt } from "./forms/attempt.js";
import type { CustomFormId, FormDefinition } from "./forms/models.js";
import { websiteHeaders, type WebsiteIdentity } from "./scope.js";
import { siteApiPaths, type SiteFeaturesResponse } from "./site-contract.js";
import { siteData } from "./site-data.js";
import { createApiClient } from "./transport/api-client.js";

export type WebsiteOptions = WebsiteIdentity & { baseUrl?: string; storage?: KeyValueStorage | null; timeoutMs?: number };
export type WebsiteReadOptions = { signal?: AbortSignal };

function jsonRequest(method: "POST" | "PUT", body: unknown, signal?: AbortSignal): RequestInit {
  return { method, body: JSON.stringify(body), signal };
}

/** Browser client bound to a single API, workspace and website. */
export function createWebsiteClient(options: WebsiteOptions) {
  websiteHeaders(options);
  const scope = { baseUrl: options.baseUrl, workspace: options.workspace, site: options.site, timeoutMs: options.timeoutMs };
  const { apiFetch: publicFetch } = createApiClient(scope);
  const session = websiteSessionStore(options);
  const { apiFetch } = createApiClient({ ...scope, getAuthToken: session.getToken, onUnauthorized: (token) => clearRejectedSession(session, token) });
  const auth = createAuthClient({ apiFetch, store: session, scope: "shop" });

  return {
    auth,
    session,
    ...siteData(apiFetch, session),
    site: {
      features: (read?: WebsiteReadOptions) => publicFetch<SiteFeaturesResponse>(siteApiPaths.features(), { signal: read?.signal })
    },
    training: {
      read: (resource: TrainingResource, read?: WebsiteReadOptions) => readTrainingResource(apiFetch, resource, read)
    },
    account: {
      get: (read?: WebsiteReadOptions) => apiFetch<AccountResponse>(authApiPaths.account(), { signal: read?.signal }),
      update: (input: UpdateAccountRequest) => saveAccountProfile(session, apiFetch, input)
    },
    forms: {
      definition: (id: CustomFormId, read?: WebsiteReadOptions) =>
        publicFetch<FormDefinition>(formsApiPaths.definition(id), { credentials: "omit", signal: read?.signal }),
      /** The rules and taken times of a form that takes bookings. Read it again when a time turns out to be taken. */
      availability: (id: CustomFormId, read?: WebsiteReadOptions) =>
        publicFetch<BookingAvailability>(formsApiPaths.availability(id), { credentials: "omit", signal: read?.signal }),
      /** Keep this attempt for uncertain retries. Start another for a separate enquiry. */
      createAttempt: (input: SubmitFormRequest) => createFormAttempt(publicFetch, input),
      /** One-shot submit. Supply the original UUID and identical answers to retry. */
      submit: (input: SubmitFormRequest, idempotencyKey?: string) =>
        createFormAttempt(publicFetch, input, idempotencyKey).submit()
    },
    commerce: {
      products: (read?: WebsiteReadOptions) =>
        publicFetch<ListProductsResponse>(shopApiPaths.products(), { signal: read?.signal }),
      product: (slug: string, read?: WebsiteReadOptions) =>
        publicFetch<ProductResponse>(shopApiPaths.product(slug), { signal: read?.signal }),
      reviews: (slug: string, read?: WebsiteReadOptions) =>
        publicFetch<ListProductReviewsResponse>(shopApiPaths.reviews(slug), { signal: read?.signal }),
      submitReview: (slug: string, input: SubmitReviewRequest) =>
        apiFetch<ProductReviewResponse>(shopApiPaths.reviews(slug), jsonRequest("POST", input)),
      validateDiscount: (input: ValidateDiscountRequest, read?: WebsiteReadOptions) =>
        publicFetch<ValidateDiscountResponse>(shopApiPaths.validateDiscount(), jsonRequest("POST", input, read?.signal)),
      quote: (input: QuoteRequest, read?: WebsiteReadOptions | AbortSignal) => {
        // Also accept the original quote(input, signal) across browser realms.
        const signal = read && "aborted" in read ? read : read?.signal;
        return publicFetch<QuoteResponse>(shopApiPaths.quote(), jsonRequest("POST", input, signal));
      },
      /** Mock checkout only. Reuse one UUID through uncertain retries of the same purchase. */
      checkout: (input: CheckoutRequest, attempt?: CheckoutAttemptOptions) =>
        apiFetch<CheckoutResponse>(shopApiPaths.checkout(), {
          ...jsonRequest("POST", input, attempt?.signal),
          ...(attempt && { headers: { "Idempotency-Key": `simulated:${attempt.idempotencyKey}` } })
        }),
      startCheckout: (input: CheckoutRequest, attempt: CheckoutAttemptOptions) => startCheckout(apiFetch, input, attempt),
      getCheckoutStatus: (attemptId: string, attempt: CheckoutAttemptOptions) => getCheckoutStatus(apiFetch, attemptId, attempt),
      orders: (read?: WebsiteReadOptions) =>
        apiFetch<ListOrdersResponse>(shopApiPaths.orders(), { signal: read?.signal }),
      order: (number: string, read?: WebsiteReadOptions) =>
        apiFetch<OrderResponse>(shopApiPaths.order(number), { signal: read?.signal })
    }
  };
}

export type { WebsiteIdentity };
export type { LiveData, MemberAccess, MemberResource, Reservation } from "./site-data.js";
