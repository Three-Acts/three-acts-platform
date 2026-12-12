import { authApiPaths, createAuthClient, websiteSessionStore } from "./auth/index.js";
import type { AccountResponse, KeyValueStorage, UpdateAccountRequest } from "./auth/index.js";
import { shopApiPaths } from "./commerce/api-contract.js";
import type {
  CheckoutRequest, CheckoutResponse, ListOrdersResponse, ListProductReviewsResponse, ListProductsResponse,
  OrderResponse, ProductResponse, ProductReviewResponse, QuoteRequest, QuoteResponse, SubmitReviewRequest,
  ValidateDiscountRequest, ValidateDiscountResponse
} from "./commerce/api-contract.js";
import { getCheckoutStatus, startCheckout, type CheckoutAttemptOptions } from "./commerce/checkout-client.js";
import { formsApiPaths, type SubmitFormRequest } from "./forms/api-contract.js";
import type { CustomFormId, FormDefinition, SubmitFormResponse } from "./forms/models.js";
import { websiteHeaders, type WebsiteIdentity } from "./scope.js";
import { siteApiPaths, type SiteFeaturesResponse } from "./site-contract.js";
import { createApiClient } from "./transport/api-client.js";

export type WebsiteOptions = WebsiteIdentity & { baseUrl?: string; storage?: KeyValueStorage | null; timeoutMs?: number };

function jsonRequest(method: "POST" | "PUT", body: unknown, signal?: AbortSignal): RequestInit {
  return { method, body: JSON.stringify(body), signal };
}

/** Browser client bound to a single API, workspace and website. */
export function createWebsiteClient(options: WebsiteOptions) {
  websiteHeaders(options);
  const scope = { baseUrl: options.baseUrl, workspace: options.workspace, site: options.site, timeoutMs: options.timeoutMs };
  const { apiFetch: publicFetch } = createApiClient(scope);
  const session = websiteSessionStore(options);
  const { apiFetch } = createApiClient({ ...scope, getAuthToken: session.getToken });
  const auth = createAuthClient({ apiFetch, store: session, scope: "shop" });

  return {
    auth,
    session,
    site: { features: () => publicFetch<SiteFeaturesResponse>(siteApiPaths.features()) },
    account: {
      get: () => apiFetch<AccountResponse>(authApiPaths.account()),
      update: (input: UpdateAccountRequest) => apiFetch<AccountResponse>(authApiPaths.account(), jsonRequest("PUT", input))
    },
    forms: {
      definition: (id: CustomFormId) => publicFetch<FormDefinition>(formsApiPaths.definition(id)),
      /** Reuse the same key and answers when retrying an uncertain submission. */
      submit: (input: SubmitFormRequest, idempotencyKey: string = crypto.randomUUID()) =>
        publicFetch<SubmitFormResponse>(formsApiPaths.submit(), {
          ...jsonRequest("POST", input), headers: { "Idempotency-Key": idempotencyKey }
        })
    },
    commerce: {
      products: () => publicFetch<ListProductsResponse>(shopApiPaths.products()),
      product: (slug: string) => publicFetch<ProductResponse>(shopApiPaths.product(slug)),
      reviews: (slug: string) => publicFetch<ListProductReviewsResponse>(shopApiPaths.reviews(slug)),
      submitReview: (slug: string, input: SubmitReviewRequest) =>
        apiFetch<ProductReviewResponse>(shopApiPaths.reviews(slug), jsonRequest("POST", input)),
      validateDiscount: (input: ValidateDiscountRequest) =>
        publicFetch<ValidateDiscountResponse>(shopApiPaths.validateDiscount(), jsonRequest("POST", input)),
      quote: (input: QuoteRequest, signal?: AbortSignal) => publicFetch<QuoteResponse>(shopApiPaths.quote(), jsonRequest("POST", input, signal)),
      checkout: (input: CheckoutRequest) => apiFetch<CheckoutResponse>(shopApiPaths.checkout(), jsonRequest("POST", input)),
      startCheckout: (input: CheckoutRequest, attempt: CheckoutAttemptOptions) => startCheckout(apiFetch, input, attempt),
      getCheckoutStatus: (attemptId: string, attempt: CheckoutAttemptOptions) => getCheckoutStatus(apiFetch, attemptId, attempt),
      orders: () => apiFetch<ListOrdersResponse>(shopApiPaths.orders()),
      order: (number: string) => apiFetch<OrderResponse>(shopApiPaths.order(number))
    }
  };
}

export type { WebsiteIdentity };
