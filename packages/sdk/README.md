# Three Acts SDK

`@three-acts/sdk` gives Three Acts sites and Source one typed client for the shared platform. API routes enforce access, validate writes, calculate quotes, and decide which site features are available. The SDK handles transport, sessions, public content reads and presentation helpers.

## Install

`@three-acts/sdk` is a private package on GitHub Packages. **Until its first version is published there, use the pinned archive described under [Pinned archive](#pinned-archive).**

Point the scope at GitHub Packages in the project's `.npmrc`. This line holds no secret, so commit it.

```ini
@three-acts:registry=https://npm.pkg.github.com
```

GitHub Packages needs a token even to read a private package, and accepts only a [personal access token (classic)](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry). Give it the single scope `read:packages`. Sign in once per computer, using the token as the password. Then install as usual.

```sh
npm login --scope=@three-acts --auth-type=legacy --registry=https://npm.pkg.github.com
npm install @three-acts/sdk
```

### Update, or stay put

- `npm outdated @three-acts/sdk` shows the installed, allowed and newest versions.
- `npm update @three-acts/sdk` takes the newest version your range allows. Before 1.0, `^0.4.0` allows `0.4.x` only. Move further deliberately with `npm install @three-acts/sdk@0.5`.
- To stay put, do nothing. `package-lock.json` pins the exact version and `npm ci` installs it on every build. A site keeps working on its version until someone updates it.
- Prereleases are published under `next`. Only `npm install @three-acts/sdk@next` or an exact version selects one.

### Install on Vercel

Add an [`NPM_RC` environment variable](https://vercel.com/kb/guide/using-private-dependencies-with-vercel) to the project, for Production and Preview, with these lines. Vercel writes them to `.npmrc` before installing. The npm registry line must stay.

```ini
registry=https://registry.npmjs.org
@three-acts:registry=https://npm.pkg.github.com/
//npm.pkg.github.com/:_authToken=YOUR_READ_PACKAGES_TOKEN
```

Adding it with `vercel env add NPM_RC --environment production < npmrc-for-vercel` keeps the line breaks. Mark it sensitive and never commit the file. It takes effect on the next deployment. When the token expires, installs fail with `401` until the value is replaced.

### Install in GitHub Actions

Use the workflow's own token with `packages: read`, and `actions/setup-node` with `registry-url: https://npm.pkg.github.com` and `scope: "@three-acts"`. In the package's settings, under **Manage Actions access**, give each consuming repository Read access.

### Pinned archive

In Three Acts Web, run its SDK installer followed by npm. Source uses the SDK in this repository directly.

```sh
node scripts/install-platform.mjs
npm ci
```

The installer reads the version and SHA-256 digests in `platform-release.json` and writes the approved archives to the ignored `.platform/releases/` directory. npm independently verifies its integrity lock. Locally, authenticate GitHub CLI to this private repository. For an approved CI install, pass `THREE_ACTS_RELEASE_READ_TOKEN` to the installer step as a fine-grained GitHub token limited to this repository with Contents read permission. Keep the credential out of the npm step.

Set `THREE_ACTS_RELEASE_DIR` to a local release directory for coordinated development. `THREE_ACTS_RELEASE_OFFLINE=1` restricts acquisition to verified cached files and that local directory. Node.js 22 or later can install and run the SDK. Three Acts platform applications use Node.js 24.

Use subpath imports for the code a feature needs. `@three-acts/sdk/content` reads published content, `@three-acts/sdk/commerce` contains typed checkout, carts and product presentation, `@three-acts/sdk/forms/react` supplies a form hook, `@three-acts/sdk/analytics` lists the events every website records and the reports built from them, and `@three-acts/sdk/payments` takes payments in the website's server code. The React entry points have an optional React 19 peer dependency. Styling and component variants belong to each application.

## Published content at build time

```ts
import { createPublishedContent } from "@three-acts/sdk/content";

const content = createPublishedContent({
  origin: "https://api.example.com",
  workspace: "acme",
  site: "handbook"
});

const articles = await content.listArticles();
const redirects = await content.listRedirects();
const policies = await content.listProjectRecords("policies");
```

Pass `language: "fr"` to read every item in one of the website's other languages. A field that isn't translated keeps the original. The `languages` of an article, question, product, author or category lists the ones it can be read in.

Pass the API origin without `/api`. The client sends the immutable workspace key and site slug, with `main` selected when the site is omitted. `listRecords` reads a published site collection. `listProjectRecords` reads an explicitly shared published project collection when the API has enabled it. Both paginate and cache reads for a build and verify the published response shape. Requests omit credentials. Keep private and personalised reads within authenticated runtime handlers. The lower-level `createContentClient` supports injected fixture transport for offline demonstrations.

## Website runtime

```ts
import { createWebsiteClient } from "@three-acts/sdk";

const website = createWebsiteClient({ workspace: "acme", site: "shop" });
const { features } = await website.site.features();

if (features.includes("forms")) {
  const signup = website.forms.createAttempt({ form: "newsletter", email: "reader@example.com" });
  await signup.submit(); // Keep signup to retry this request if the response is lost.
}
```

The browser client defaults to the same-origin `/api` proxy. An explicit remote `baseUrl` includes the API path, for example `https://api.example.com/api`. Use HTTPS for remote endpoints. HTTP on localhost and loopback addresses supports local development. The API validates the selected workspace/site and caller independently. The identifiers are public routing information.

- `auth` exposes `signIn`, `signUp`, `restore` and `signOut`. Browser sessions are scoped to the configured API, workspace and site. Set `storage: null` for in-memory session storage. `signOut` clears the stored session before it returns its promise, so the device is signed out even if the network hangs or the page closes. It then tells the API, which ends the account's logins on every device if it can be reached, and the promise settles when the API answers or after two seconds.
- `account` exposes `get` and `update` using the active shopper session.
- `commerce` exposes product and review reads, review submission, discount validation, quotes, checkout and shopper orders. The shared API calculates the quote. The same route contracts and response types are available from the commerce subpath.
- `forms.definition` reads an enabled site's published custom form definition. `forms.availability` reads the [times people can book](#bookings). `forms.submit` accepts built-in forms and typed custom fields. Local validators and React hooks provide input feedback. The API applies the published site's validation rules.
- When a quote reports `payment.mode === "hosted"`, use `commerce.startCheckout` with an application-generated UUID v4 idempotency key. Keep the same key for a retry of the same request and for `commerce.getCheckoutStatus` on the same attempt. A pending result may include the approved provider redirect. Redirect arrival alone is insufficient to verify payment. Use the headerless legacy `commerce.checkout` path for a quote without hosted mode; the API rejects a hosted attempt after a payment configuration downgrade.

### Member content and changing values

Use these methods from the site's active browser client when the agency has configured the corresponding keys. The access summary helps tailor navigation. The API checks permission and any ownership rule again for each private resource. Keep protected content out of static builds, public collections and shared caches.

```ts
const session = await website.live.read("morning-class");
// available can be zero. A null value means this entry has no capacity counter.

// Once signed in, inside the member's page or island
const access = await website.membership.access();
if (!access.suspended && access.permissions.includes("notes.read")) {
  const { content } = await website.membership.resource("class:notes");
  if (typeof content === "string") notesElement.textContent = content;
}
```

Treat `content` and the live entry's `value` as unknown data. Check their shape for your site before rendering. A private read can still fail after the summary was loaded. Clear the previous result on failure, account change or sign-out. An HTTP 401 asks for sign-in and 403 means the member lacks permission.

An active account's summary can include an `identityId`. A trusted subscription adapter should retrieve this ID itself from the API using the verified member session. Never accept it from a browser form as proof of identity.

For a capacity entry, let the API confirm the reservation. An earlier availability check cannot promise a place.

```ts
// Generate once per new booking, in the member's submit handler.
const booking = { requestId: crypto.randomUUID(), quantity: 1 };
const confirmed = await website.live.reserve("morning-class", booking);

// On a later cancellation, for the same account
const released = await website.live.release("morning-class", booking);
```

Keep the request ID, entry key and quantity with the booking. If a response is lost, retry the same action with those same inputs. Cancelling a request locally can stop waiting for a response even after the server recorded it. Treat HTTP 409 as a conflict and refresh availability. Each method accepts a final `{ signal }` option. Product checkout continues to use `commerce` and its inventory checks.

### Request errors

A failed request throws `ApiRequestError` with a `kind` and `code` to branch on. When the API cannot be reached, `kind` is `network` or `timeout` and `message` is fit to show a visitor. Log `error.cause` for the technical failure.

### Cancelling website reads

Pass an optional final `{ signal }` to `site.features`, `account.get`, `forms.definition`, `forms.availability`, the opt-in `training.read` and the commerce methods `products`, `product`, `reviews`, `validateDiscount`, `quote`, `orders` and `order`. The original `quote(input, signal)` also works. For `getCheckoutStatus`, include the signal alongside the attempt key.

Use one controller per view. Call `controller.abort()` when leaving it or switching products. Start a fresh controller for the next load or retry.

```ts
import { ApiRequestError, createWebsiteClient } from "@three-acts/sdk";
import type { QuoteRequest } from "@three-acts/sdk/commerce";

const website = createWebsiteClient({ workspace: "acme", site: "shop" });

async function loadSelection(slug: string, input: QuoteRequest, signal: AbortSignal) {
  try {
    const [detail, quote] = await Promise.all([
      website.commerce.product(slug, { signal }),
      website.commerce.quote(input, { signal })
    ]);
    if (!signal.aborted) return { product: detail.product, quote };
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === "aborted") return;
    throw error;
  }
}
```

Ignore a cancelled view's result. Show a retry for a timeout on the current view. Cancelling a write does not confirm its outcome. Keep the original attempt key for uncertain retries.

## Configured forms and retries

Keep one client per website. Both definition lookup and submission use its public transport, omit cookies and never attach the shopper token. This React example uses the same client for both.

```ts
import { createWebsiteClient } from "@three-acts/sdk";
import type { FormDefinition } from "@three-acts/sdk/forms";
import { useConfiguredForm } from "@three-acts/sdk/forms/react";

const client = createWebsiteClient({
  baseUrl: "https://api.example.com/api", workspace: "acme", site: "studio"
});

export function loadEnquiry() {
  return client.forms.definition("custom-enquiry");
}

// Pass the loaded definition to your component and call this hook during render.
export function useEnquiry(definition: FormDefinition) {
  const form = useConfiguredForm({ forms: client.forms, definition });
  return {
    ...form,
    send: (email: string, department: string, message: string) =>
      form.submit({ email, fields: { department, message } })
  };
}
```

Render the returned fields and keep the draft in component state. Display errors such as `errors.email` and `errors["fields.department"]` beside their controls, associate them with `aria-describedby` and focus the first invalid control. Show `errors.fields`, `errors.form` and `message` at form level. Local checks run on submit. Set `validateLocally: false` for server-only feedback.

You can pass a custom `apiFetch` in place of `forms`. Both hooks accept inline callbacks. If the same component switches between sites or forms, pass a stable `scopeKey` such as `JSON.stringify([baseUrl, workspace, site, formId])` or call `reset()` when switching. Changing the callback alone preserves the pending attempt and its original transport.

The hook includes the reviewed revision and returns `true` only on success. The server returns `form_changed` for a missing or stale revision. When `definitionChanged` is true, offer to reload with `loadEnquiry()` while retaining the draft. Use `reconcileConfiguredFields(previous, next, draft.fields)` from `@three-acts/sdk/forms` to separate compatible `fields` from `removed` answers. Keep those removed values visible for review and exclude them from the new request. Ask the visitor to review before sending again. Use the same website throughout recovery. Switching clients or revisions, calling `reset()` or receiving `form_changed` releases the hook's attempt.

### Without React

Keep one attempt per logical submission in memory. After a lost response, retry the same attempt. The captured body includes nested answers, any brief and the original revision. This example lets the visitor press Send again after a timeout or network error.

```ts
import { ApiRequestError, createWebsiteClient } from "@three-acts/sdk";
import type { FormAttempt, SubmitFormRequest } from "@three-acts/sdk/forms";

const client = createWebsiteClient({ workspace: "acme", site: "studio" });

export function createSendHandler() {
  let attempt: FormAttempt | undefined;
  return async function send(answers: SubmitFormRequest) {
    if (!attempt?.matches(answers)) attempt = client.forms.createAttempt(answers);
    const current = attempt;
    try {
      const receipt = await current.submit();
      if (attempt === current) attempt = undefined;
      return receipt;
    } catch (error) {
      if (attempt === current && error instanceof ApiRequestError && error.code === "form_changed") {
        attempt = undefined;
      }
      throw error;
    }
  };
}
```

Create one handler per form. Disable Send while pending. After a network failure call the same handler with the original answers to retry. The API can replay a saved receipt even after the definition changes. On `form_changed`, load the current definition and let the visitor review their answers. Changed answers, a reviewed new revision or a fresh handler for a deliberate second enquiry start a new attempt. A successful send also releases the previous attempt. For non-React hints use `validateConfiguredSubmission(definition, answers)` from `@three-acts/sdk/forms`.

### Bookings

A form takes bookings when its definition has `availability`. Bookings need a shared site. Read the rules and the taken times together, let the visitor choose a free time, and send it as `booking` with the other answers. A booking always needs a `name`.

```ts
import { ApiRequestError, createWebsiteClient } from "@three-acts/sdk";
import { formatStart, upcomingSessions } from "@three-acts/sdk/forms";

const client = createWebsiteClient({ workspace: "acme", site: "winery" });

export async function loadSessions(people: number) {
  const { availability, ...context } = await client.forms.availability("custom-tasting");
  if (availability.type !== "sessions") return [];
  return upcomingSessions(availability, context, { people }).map(({ free, left, start }) => ({ start, free, left, label: formatStart(start) }));
}

export async function book(start: string, people: number, name: string, email: string) {
  const { revision } = await client.forms.definition("custom-tasting");
  try {
    await client.forms.submit({ form: "custom-tasting", revision, name, email, fields: {}, booking: { start, people } });
  } catch (error) {
    // Someone else was faster. Load the times again and let the visitor choose another.
    if (error instanceof ApiRequestError && error.code === "booking_full") return false;
    throw error;
  }
  return true;
}
```

| `availability.type` | Show the visitor | Send in `booking` |
| --- | --- | --- |
| `appointments` | The services, then `bookableTimes(availability, { date, service }, context)` | `service`, `start` |
| `reservations` | `bookableTimes(availability, { date, people, item, length }, context)`. Offer the items when `chooseItem` is set, and `bookingLengths(availability)` when there is more than one. | `start`, `end`, `people`, and `item` when chosen |
| `sessions` | `upcomingSessions` | `start`, `people` |
| `multi-day` | Dates first, then `bookableItems(availability, { start, end, people }, context)`. Times are the visitor's only when `availability.times` is set. | `start`, `end`, `item`, `people` |

Leave out `people` when `asksPeople(availability)` is false. Times are the business's own clock, such as `2026-12-30T18:00`, whatever time zone the visitor is in. Never convert them with `new Date`. `formatStart`, `formatDay` and `formatClock` show them, and `timeZone` names the zone.

Three Acts Web has a [complete booking form](https://github.com/Three-Acts/three-acts-web/blob/main/docs/bookings.md) for all four types.

The API checks every booking again and takes the time while it saves the answers, so two people never get the same one. A taken time returns HTTP 409 `booking_full`. Other problems are under `booking.start`, `booking.end`, `booking.people`, `booking.item` and `booking.service`.

## Authenticated server routes

```ts
import { createServerApiClient } from "@three-acts/sdk/server";

const api = createServerApiClient({
  baseUrl: "https://api.example.com/api",
  workspace: "acme",
  site: "portal",
  getAuthToken: () => requestUserToken
});
```

Create this Node-only client per request. Obtain `requestUserToken` from the application's authenticated request context. The client sends the request's bearer without persisting it. The API retains session signing and privileged operations.

For Source REST endpoints pass `getAuthToken` to `createApiClient` with the scoped API URL. Requests reject redirects. Every transport call, including writes, shares one `timeoutMs` budget (20 seconds by default) across token lookup, fetch and reading the response. A synchronous getter can ignore the supplied signal. An asynchronous getter can pass it to its refresh request. Cancellation during lookup prevents the API call even if the getter finishes later.

`ApiRequestError` exposes `kind`, `code`, `status` and `details`. Caller cancellation has kind `aborted` and an expired deadline has kind `timeout`. An unexpected token supplier failure has kind `token` and code `token_unavailable`. Explicit `ApiRequestError` session checks retain their original status and code. Other kinds include `network`, `unreadable` and `api`.

## Take payments on the website

A website takes payments with its own provider account. The provider's keys are variables of that website's Vercel project. The API prices the cart, holds the stock and creates the order. It never sees a provider key.

```ts
// Server code only. Importing this entry in browser code fails the build.
import { createPaymentsHandler, definePayments, stripe } from "@three-acts/sdk/payments";

const payments = definePayments(stripe);
export default { fetch: createPaymentsHandler(payments, process.env) };
```

Serve the handler at `/api/payments/*`. The API calls `describe`, `start`, `retrieve` and `find`. The provider calls `webhook`. The handler enforces the same rules for every adapter.

- It answers only requests signed with `PAYMENT_SITE_SECRET`, and signs its replies.
- It starts a payment only on the account the API reserved, and refuses a payment with another attempt, amount or currency.
- It sends shoppers only to HTTPS addresses.
- A webhook becomes a notice with IDs. The API then asks `retrieve` what happened. The provider gets a 2xx only once the API has accepted the notice.
- It limits the size and time of every request.
- Replies hold only the fields of the contract, and never a value read with `env.secret`. An unexpected error is logged by its type and place, without its message.

| Variable | Value |
| --- | --- |
| `PAYMENT_SITE_SECRET` | Shared with the API for this website, at least 32 characters. Payments are off without it |
| `PAYMENT_MODE` | `test` allows test keys. Live keys refuse it |
| `PUBLIC_WORKSPACE`, `PUBLIC_SITE`, `API_ORIGIN` | The website's usual identity and API. `PUBLIC_API_URL` also works in place of `API_ORIGIN` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Read by the `stripe` adapter |

For another provider, pass `definePayments` a function that returns a `PaymentAdapter`. Throw `InvalidWebhookError` for a wrong signature and `PaymentProviderError` for an unusable answer. [Set up a website, and a complete adapter example](https://github.com/Three-Acts/three-acts-web/blob/main/docs/payments.md)

## Publish a version

Pushing a version tag runs [the publish workflow](../../.github/workflows/publish-sdk.yml). This repository needs [write access to the package](../../docs/switching-over.md) first. It repeats the full CI checks, refuses a tag that differs from `package.json` or a commit that is not on `main`, and publishes with the workflow's own short-lived token. No publishing token is stored. A plain version becomes `latest` and a prerelease such as `0.5.0-rc.1` becomes `next`. GitHub Packages refuses to publish the same version twice.

1. On a branch, run `npm version 0.4.0 --no-git-tag-version` with the new version. Set the same version in `packages/authoring/package.json` and in the `@three-acts` dependencies of both packages that use it, and merge it once the API it needs is live.
2. On the merged `main`, run `git tag v0.4.0` and `git push origin v0.4.0`.
3. Check the **Publish SDK** run, then the package page. On the first publish confirm that the package is **Private** and linked to this repository, and grant access to the people and repositories that install it.

The package has no provenance statement. [npm provenance](https://docs.npmjs.com/generating-provenance-statements) covers public packages built from public repositories only.

## Develop and release

From the repository root:

```sh
npm ci
npm run build -w @three-acts/sdk
npm test -w @three-acts/sdk
```

Build and test copy the wire types from `apps/api/src/contracts`, which owns them. Both always come from the same commit.

To prepare a release archive, commit your changes and run:

```sh
npm run stage:release -w @three-acts/sdk -- /path/to/output
```

This builds the SDK and writes `platform-release.web.json` with its digest. Attach the archive to a GitHub release of this repository, tagged with the version. Releases up to `v0.4.0-rc.6` are in `three-acts-sdk`. In Three Acts Web, copy that file to `platform-release.json`, replace the archive in `vendor`, and update the package version and lockfile together. Verify Web from a clean checkout. Incompatible route, payload or authorization changes need a versioned contract and migration plan.

See the platform repositories for API setup, Source authoring, and the Astro site workflow.

- [Three Acts API](../../apps/api/README.md)
- [Three Acts Source](../../apps/source/README.md)
- [Three Acts Web](https://github.com/Three-Acts/three-acts-web)

### Using the SDK in a custom website

Use the same API base URL, workspace and site in every widget. In a browser, `websiteSessionStore({ baseUrl, workspace, site })` from `@three-acts/sdk/auth` shares the default session with `createWebsiteClient`. Passing an explicit storage implementation or `null` opts out of the shared browser instance. Server calls never reuse a browser singleton. Websites previously using the template's older storage key require a fresh sign-in.

- `client.auth.resetPassword(token, password)` consumes an invite or reset link. Read the token from the URL fragment and immediately remove it from browser history. The Web template includes the complete recovery page.
- `client.forms.submit(answers, key)` accepts a UUID v4. Omitting the key creates a new submission on every call. For retryable submissions use [configured forms and retries](#configured-forms-and-retries).
- For a custom storefront use `commerce.quote` before rendering a provider's methods. Keep one attempt key through `commerce.startCheckout` and `commerce.getCheckoutStatus`. Use only the API's confirmed status for fulfilment. The payment provider is chosen [in the website's own server code](#take-payments-on-the-website).
