import type { PaymentMethod } from "../commerce/models.js";
import type {
  FindPaymentRequest, PaymentDescription, PaymentMode, PaymentNotice, RetrievePaymentRequest,
  StartPaymentRequest, WebsitePayment, WebsiteRefund
} from "../commerce/website-payments.js";

/** What an adapter may read about its website. */
export type PaymentEnv = {
  /** This website, as `workspace/site`. Store it with each payment, because other sites may share the account. */
  site: string;
  /** A secret variable. Payments stay off while it is missing, and its value never leaves in a reply. */
  secret(name: string): string;
  /** Any other variable, such as a public merchant number. */
  value(name: string): string | undefined;
};

export type PaymentWebhook = {
  /** The exact bytes the provider sent and signed. */
  body: Uint8Array;
  headers: Headers;
};

/**
 * One payment provider. The handler checks every result against the API's
 * request. Stop work when `signal` aborts, and throw whenever unsure.
 */
export type PaymentAdapter = {
  /** Short lowercase name, stored with every order. */
  provider: string;
  mode: PaymentMode;
  /** Changes whenever the provider key changes. Only a hash of it is sent. */
  fingerprint: string;
  methods: PaymentMethod[];
  /** Lowercase ISO codes, with inclusive limits in minor units. */
  currencies: PaymentDescription["currencies"];
  /** Create the payment. The same attempt must always give the same payment. */
  start(request: Omit<StartPaymentRequest, "account">, signal: AbortSignal): Promise<WebsitePayment>;
  /**
   * Ask the provider for the payment's current state. A failed payment must be
   * reported as failed. With `refundReference`, also return that refund once it is final.
   */
  retrieve(request: RetrievePaymentRequest, signal: AbortSignal): Promise<{ payment: WebsitePayment; refund?: WebsiteRefund }>;
  /** Return `null` only when the provider has proved that no payment exists. */
  find(request: FindPaymentRequest, signal: AbortSignal): Promise<WebsitePayment | null>;
  /**
   * Verify the provider's signature, then say which payment to look at.
   * Return `null` for events about anything else.
   */
  webhook(request: PaymentWebhook, signal: AbortSignal): Promise<PaymentNotice | null>;
};

/** Creates the adapter from the website's variables. */
export type Payments = (env: PaymentEnv) => PaymentAdapter;

export function definePayments(payments: Payments): Payments {
  return payments;
}

// The messages below are fixed, because the handler writes them to the log.

/** A variable is missing or has the wrong form. Payments stay off until it is fixed. */
export class PaymentSetupError extends Error {
  override name = "PaymentSetupError";
  constructor(variable: string) {
    super(`Check ${/^[A-Z][A-Z0-9_]*$/.test(variable) ? variable : "the payment variables"} in this website's Vercel project, then redeploy.`);
  }
}

/** The provider could not be reached, refused, or gave an answer that proves nothing. */
export class PaymentProviderError extends Error {
  override name = "PaymentProviderError";
  constructor(status?: number) {
    super(Number.isInteger(status) ? `The payment provider answered with HTTP ${status}.` : "The payment provider gave no usable answer.");
  }
}

/** The webhook did not come from the provider. */
export class InvalidWebhookError extends Error {
  override name = "InvalidWebhookError";
  constructor() {
    super("The webhook was not signed by the payment provider. Check the webhook secret.");
  }
}
