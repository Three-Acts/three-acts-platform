# Payment providers

A provider's adapter is code in the website that uses it. The SDK has none and favours no provider. The website template has one for Stripe as an example, and an agent can write another in a website. Nothing changes in the API or in Source.

A fix to an adapter has to be made in every website that has a copy. Once enough websites have shown which providers are common and which problems they share, those adapters can move into the SDK.

The website's `docs/payments.md` explains how to choose a provider, set its keys and write an adapter. This page explains what the API relies on, and what we know about PayFast and Peach Payments.

## What the API relies on

The messages are defined in [website-payments.ts](../src/contracts/commerce/website-payments.ts). The API gives the website 3 seconds to describe itself, 15 to start a payment, 10 to look one up and 25 to search for one.

| The adapter must | Otherwise |
| --- | --- |
| Return the same payment when `start` repeats an attempt ID | A shopper could pay twice. |
| Close the payment page at `expiresAt`, 30 minutes after checkout, or at most three minutes later | A shopper can pay after the stock was released, which is 35 minutes after checkout. It becomes an order only if the items are still in stock. See [late payments](payment-recovery.md#late-payments). |
| Report a payment's status, amount, currency and attempt ID from the provider in `retrieve` | The API refuses the payment, and nobody gets an order. |
| Report a payment that ended unpaid as `failed` or `expired` | The stock stays on hold until the [time limit](finance.md#the-time-limit). |
| Return `null` from `find` only when the provider has proved that no payment exists, and throw when unsure | Stock can be released for a payment that someone may still make. |
| Leave a refund out until it is final, and subscribe to the message that says so | The refund isn't recorded. |

The API checks what it can: the account, the attempt, the reference, the amount and the currency. It can't tell whether an adapter reports a wrong status, so test every outcome in the provider's sandbox: paid, declined, abandoned, a repeated start, a lost answer, a late message and a refund.

One payment per cart, on the provider's own HTTPS page, in a currency with two decimals. Embedded forms, subscriptions and invoices need changes to the contract first.

## PayFast and Peach Payments

Neither has an adapter. We reviewed their official documentation on 22 December 2026, without a test account.

The API ends a payment that nobody finishes at the [time limit](finance.md#the-time-limit), and keeps one that arrives late. That makes a provider without a closing time possible, but every late payment is work for a person: refund it or agree on something with the shopper. It doesn't replace a lookup. Without one, the API learns of a payment only from the provider's message.

### PayFast

PayFast documents how to sign its form and its notifications.

| Finding | What it means now |
| --- | --- |
| The browser posts a signed form to start a payment. There is no session on the server. | `start` must return an address, so the website needs a page of its own that posts the form. |
| No closing time is documented. A shopper could pay after the stock was released. | The payment is kept as a late payment. Someone has to refund it or arrange it with the shopper. |
| For a one-time payment only `COMPLETE` is documented. Failed and abandoned payments send nothing. | The time limit ends an abandoned payment and frees its stock. |
| The transaction query needs PayFast's own payment ID, which doesn't exist until someone pays. | `start` has no reference to return, and `retrieve` can't look up an open payment. |
| The transaction history lists merchant IDs. Its sandbox use, and how soon a payment appears, are not documented. | `find` can't prove that there is no payment. It must throw. |

The time limit and late payments cover the second and third rows. What is left is a payment whose notification never arrives: PayFast took the money, and the API can't find out. Test in the sandbox how often PayFast repeats a notification before you take it live.

Sources: [custom integration](https://developers.payfast.co.za/docs), [API reference](https://developers.payfast.co.za/api).

### Peach Payments

Checkout V2 creates a session on the server and signs its webhooks, which suits the API better.

| Finding | What it means now |
| --- | --- |
| `merchantTransactionId` holds 16 characters. An attempt ID has 36. | The adapter needs another field that both the status and the webhook return. We haven't confirmed one. |
| The status lookup needs the `checkoutId`. A session whose creation answer was lost can't be found. | `find` must throw. The time limit closes the payment. |
| No closing time and no way to cancel are documented for V2. | A payment can arrive late. It is kept for a person to handle. |
| The status page doesn't define expired or declined results, and the webhook page lists `000.000.000` as pending while other pages don't. | The adapter can't tell reliably which payments ended. Get the list of codes from Peach in writing. |
| Peach recommends Peach Orchestration's Hosted Checkout for new integrations. | Review that product before writing an adapter for V2. |

Sources: [Hosted Checkout V2](https://developer.peachpayments.com/docs/v2-checkout-hosted), [create a checkout](https://developer.peachpayments.com/reference/post_v2-checkout), [checkout status](https://developer.peachpayments.com/reference/get_v2-checkout-checkoutid-status), [webhooks](https://developer.peachpayments.com/docs/checkout-webhooks).

### Next step

Ask each provider in writing how long a payment page stays open, whether it can be paid late, and how to look up a payment by our reference. Ask for a sandbox account too.
