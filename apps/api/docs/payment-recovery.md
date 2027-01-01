# Payment recovery

Most payments settle when the provider's message arrives. The scheduled check covers the ones whose message was lost, and ends the ones that nobody finishes. The review list has the payments that aren't settled yet, and those that need a person.

## Schedule the check

The API's `vercel.json` runs this check and [website actions](site-automation.md) once a day, for the whole API: the check between 01:00 and 02:00 UTC, the actions between 13:00 and 14:00 UTC. The check covers every shop, on shared and dedicated databases, including shops that are turned off and shops whose site is archived.

1. Apply the [payment migrations](finance.md#set-up-a-site) to every site database.
2. Set `CRON_SECRET` on the API's Vercel project to 32 to 512 random characters, for example from `openssl rand -hex 32`, and deploy. Vercel sends it with every call. **Without it every run is refused.** All scheduled jobs use the same secret.

Once a day is all that Vercel's [Hobby plan](https://vercel.com/docs/cron-jobs/usage-and-pricing) allows. It refuses to deploy the API with a job that runs more often.

**To run them every minute**, move the Vercel team to Pro, then set both schedules in `vercel.json` to `* * * * *` and release. To stay on Hobby, remove `crons` from `vercel.json` and have another scheduler call `GET /api/cron/payments` and `GET /api/cron/automations` over HTTPS every minute with `Authorization: Bearer <CRON_SECRET>`. Don't send a workspace or site header.

### What waits while they run once a day

The times further down are the earliest ones. Each waits for the next run.

- **An unfinished checkout** keeps its stock and promotion for up to a day, instead of 35 minutes. An administrator can [close it sooner](#close-a-payment-as-unpaid). A shopper with three unfinished payments can't start another until one ends.
- **A payment whose message got lost** becomes an order up to a day later. Payments whose message arrives become orders at once.
- **A late payment whose message got lost** isn't noticed, because that is only looked for in the first hour after the checkout ended. Compare the provider's dashboard with the orders.
- **Webhooks and other website actions** can go out up to a day late, and so can each retry. A paid order, or the payment check, also sends what is due for its site.
- **Order and form emails that failed twice** wait for the next submission, the next sale or the next run. All others go out at once.

Don't take live payments this way for a shop with little stock.

Runs may overlap. Each payment and each delivery is claimed by one run.

### Watch the result

```json
{ "sites": 4, "checked": 2, "paid": 1, "failed": 0, "expired": 0, "pending": 1,
  "credentials": 0, "mismatch": 0, "unavailable": 0, "review": ["cedar-house/shop"],
  "actions": { "sites": 4, "errors": 0, "delivered": 1, "retry": 0, "blocked": 0 } }
```

`actions` is there on shared Source. The same run sends the [order emails](site-automation.md#order-emails) and other actions that are due.

Vercel's scheduler keeps the status of each run, not its answer. In Vercel, watch for a run that is missing or doesn't answer with 200. `503 payment_check_failed` means that at least one site couldn't be checked. The others were. The API log names the site.

To see the answer, call the route yourself with the secret. Its counts are for that call alone, so they can be zero while a payment has a problem. Someone has to look when `review` isn't empty. It names the sites where a payment has been open for two hours, or where money arrived after a checkout ended and needs a decision. If the site is archived, restore it to look at the payment. The payments, and what is wrong with each, are in Source under **Ecommerce → Orders**.

### What each run does

- It takes ten payments of a site at a time, the longest waiting first, until none is due or a minute has passed. It checks four sites at a time. What a stopped run had taken can be taken again after two minutes.
- A payment with a provider reference is checked after five minutes, then every five minutes while it is pending.
- When the website or provider can't answer, or reports a payment that doesn't match, the wait grows.
- 35 minutes after the checkout began, whatever the wait, its time is over. The check asks once more, and settles a payment that was made in time. Anything else, no answer included, ends the checkout as expired and releases its stock. It is the same as [closing it by hand](#close-a-payment-as-unpaid), and the record says `time limit` instead of a name. See [the time limit](finance.md#the-time-limit).
- A payment that was closed, by hand or at the time limit, is checked right away, and again every ten minutes, for as long as the customer could still pay. This stops when the provider says that the payment failed or expired, when money arrives, or one hour after it was closed. Each check counts as `expired` in the result, or as `paid` when it made the order.
- Any other ended payment is not checked again, because the provider or the elapsed time has ruled out a payment. If the provider still reports money for it, that is a [late payment](#late-payments).

To check one site now, send `POST /api/finance/recovery` with `X-Workspace`, `X-Site` and an administrator's session. The answer has the same counts, and `review` is `true` or `false`.

## Review payments

In Source, these payments are rows at the top of **Ecommerce → Orders**. Open one to see what is wrong and what you can do. Only workspace administrators see them. The API's review list has up to 25 payments, also while the shop is off: first the ended ones that need a person, then the open ones, oldest first.

An ended payment (`failed` or `expired`) is on the list for one reason: the website reported money for it after it ended. Someone has to look at it, whatever its issue is. See [late payments](#late-payments).

`GET /api/finance/recovery` needs a signed-in workspace administrator, because the list names customers. It returns `{ available: false }` for a site without a shop database, or:

```json
{ "available": true, "more": false, "attempts": [{
  "id": "2742e812-2cb8-44be-a003-34b64f48f4d9", "provider": "stripe", "reference": "cs_live_…",
  "status": "expired", "createdAt": "2026-12-22T08:00:00.000Z", "overdue": false,
  "checks": 2, "nextCheck": null, "issue": "late_payment",
  "orderNumber": "TA-1042", "amount": 25, "currency": "USD",
  "customerName": "Ada Byron", "customerEmail": "ada@example.com",
  "items": [{ "name": "Teapot", "quantity": 1 }], "paid": null, "canCreateOrder": true }] }
```

`amount` is what the order costs. `paid` is `{ amount, currency }` when the provider reported another amount or currency, and otherwise null. `test: true` marks a test payment. `canCreateOrder: true` means that a late payment can still [become its order](#late-payments).

Use `reference` to find the payment in the provider's dashboard. It is `null` when the API never learned it. In that case search the dashboard by date and amount.

| Issue | What it means | What to do |
| --- | --- | --- |
| none | The payment is open and will be checked again. | Wait. It ends by itself 35 minutes after the checkout began. |
| `unavailable` | The website or its provider didn't answer. | See [below](#when-online-payment-is-unavailable). |
| `credentials` | The website now uses another provider, mode or account. | Put the old account back until the payment ends. At its time limit it is closed without an answer. |
| `mismatch` | The provider reports another amount, currency, attempt or reference. `paid` has the amount if that is what differs. | Compare the payment with the provider. Don't ship anything. |
| `late_payment` | The shopper paid the right amount after the checkout ended, and it couldn't become an order. | See [late payments](#late-payments). |

### Close a payment as unpaid

A payment that nobody finishes ends by itself at the [time limit](finance.md#the-time-limit). Do this to free its stock sooner, or when the scheduled check doesn't run. Look it up at the provider first.

`POST /api/finance/resolve` with `{ "attemptId": "…", "action": "close_unpaid" }`

- The API asks the website first. If the website reports the payment as paid, the API creates the order and answers `409 payment_paid`.
- If the website reports a paid payment that doesn't match the checkout, for example with another amount, the API ends the checkout and releases the stock. It never creates an order from such a payment. The payment moves to the ended ones on the list, so you can refund it at the provider and mark it as handled.
- Otherwise it ends the payment as expired, releases the stock and records who did it.
- If the website can't answer, the payment is closed on your word. One that an earlier check marked as a `mismatch` stays on the list until someone marks it as handled.
- A shopper who still has the payment page open can still pay. Cancel the payment at the provider too, when it allows that. The scheduled check keeps asking until nobody can pay any more. Money that still arrives is a [late payment](#late-payments).
- If the website can't answer for that whole time, only the provider's own message can still report the payment. After an outage, compare the provider's dashboard with your orders.

### Late payments

A payment is late when the provider reports it as paid after the API closed its checkout and released the stock.

**All the items are still in stock.** The API takes them again and creates the normal order, with the price, promotion and address from the checkout. Nobody has to do anything. It runs the same `order.paid` automation as any other order. If the shopper paid again in the meantime, there are two orders.

**Something is sold out.** There is no order, nothing is refunded and the customer isn't told. The payment goes on the review list, and stays there until staff decide by the shop's own policy:

- **Refund it.** Find the payment in the provider's dashboard with its reference and refund it there. When the website reports the full refund, the payment leaves the list by itself. Otherwise, and after refunds in parts, mark it as handled.
- **Keep the sale.** Agree on it with the customer, and leave the payment on the list. Once the items are in stock, create the order: `POST /api/finance/resolve` with `{ "attemptId": "…", "action": "create_order" }`. It takes the stock and answers `{ "attemptId", "status": "paid" }`. Doing it twice makes one order. Don't create an order for a payment you refunded.
- **Settle it another way.** Mark it as handled.

Mark a payment as handled with `{ "attemptId": "…", "action": "late_payment_handled" }`. The API takes it off the list without an order and deletes the customer's details from it. It doesn't come back when the provider reports the same payment again.

A late payment is always left to staff, and can't become an order, when the provider had reported it as failed or expired by the time the checkout ended, because the address was deleted then. So is a payment that doesn't match the ended checkout, with the issue `mismatch` or `credentials`.

When a refund is the first the API hears of a late payment, it takes no stock and makes no order. A refund of a payment without an order isn't recorded. A site can't be archived until someone has handled its late payments. See [archiving a site](finance.md#archive-or-delete-a-site).

When a checkout ends unpaid, the API keeps the name, email and items in case money still arrives. It keeps the address and the rest of the checkout too, unless the provider had ruled out a payment by then. The scheduled check deletes all of it 30 days after the checkout ended, unless a late payment still has to be handled.

All of these actions need a signed-in workspace administrator. They answer `{ "attemptId", "status": "failed" | "expired" | "paid" }`. Repeating one is safe. The API records who did it.

| Code | Meaning |
| --- | --- |
| `400 invalid_payment_action`, `400 invalid_checkout_attempt` | The request isn't valid. |
| `401`, `403` | Sign in as a workspace administrator of this site. |
| `404 checkout_not_found` | This site has no such payment. |
| `409 payment_paid` | It was paid. Its order is under Orders. |
| `409 no_late_payment` | There is no late payment here. Refresh the list. |
| `409 not_enough_stock` | The order can't be created until every item is in stock. If one was deleted, or `canCreateOrder` is missing, it can't be created at all. |
| `503 payment_store_unavailable` | The database didn't answer. Try again. |

### Check a payment with its reference

When the review list has no reference but you found the payment at the provider, send it to the API: `POST /api/finance/reconcile` with `{ "attemptId": "…", "providerReference": "…" }`. The API asks the website for that payment and settles it only if everything matches.

## When online payment is unavailable

Shoppers see `payment_unavailable`. `GET /api/site/readiness` answers 503 with `error.details.check` set to `payment`. The API log says why, in a line that starts with `[payments]`.

| In the API log | Check |
| --- | --- |
| `the site has no usable website address` | The site's address in Source. It must be a public HTTPS address without a path. |
| `PAYMENT_SITE_SECRET is not set for this site` | The variable in the API, or managed hosting for the site. |
| `HTTP 404 without a valid signature` | The website has no payment function. Deploy a version that has one. |
| `HTTP 301`, `302`, `307` or `308 without a valid signature` | The address redirects. Use the final address in Source. A Vercel login page can look the same. |
| `HTTP 401 without a valid signature` | `PAYMENT_SITE_SECRET`, the workspace or the site differs between the API and the website, or a clock is wrong. If the website's log is empty, production asks for a Vercel login. Turn that off. |
| `HTTP 503 without a valid signature` | `PAYMENT_SITE_SECRET` is missing on the website, or was added after the last deployment. |
| `HTTP 503 payments_off` | The website has no provider, or one of its keys is missing. Its own log names the variable. |
| `HTTP 503 provider_unavailable` | The provider failed or refused the key. The website's log says more. |
| `ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ABORT_ERR` | The website is down or too slow, or its domain is wrong. |
| `payment_store_unavailable`, `payment_return_unconfigured` | The site's database settings, or `PAYMENT_RETURN_ORIGIN`. |

Payments that are already open may still settle. Check the review list before you ask a shopper to pay again.
