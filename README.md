# Three Acts SDK

`@three-acts/sdk` gives Three Acts sites and Source one typed client for the shared platform. API routes enforce access, validate writes, calculate quotes, and decide which site features are available. The SDK handles transport, sessions, public content reads and presentation helpers.

## Install

In Three Acts Source and Web, run the repository's SDK installer followed by npm.

```sh
node scripts/install-platform.mjs
npm ci
```

The installer reads the version and SHA-256 digests in `platform-release.json` and writes the approved archives to the ignored `.platform/releases/` directory. npm independently verifies its integrity lock. Locally, authenticate GitHub CLI to the private SDK repository. For an approved CI install, pass `THREE_ACTS_RELEASE_READ_TOKEN` to the installer step as a fine-grained GitHub token limited to the private SDK repository with Contents read permission. Keep the credential out of the npm step.

Set `THREE_ACTS_RELEASE_DIR` to a local release directory for coordinated development. `THREE_ACTS_RELEASE_OFFLINE=1` restricts acquisition to verified cached files and that local directory. Node.js 22 or later can install and run the SDK. Three Acts platform applications use Node.js 24.

Use subpath imports for the code a feature needs. `@three-acts/sdk/content` reads published content, `@three-acts/sdk/commerce` contains typed checkout, carts and product presentation, and `@three-acts/sdk/forms/react` supplies a form hook. The React entry points have an optional React 19 peer dependency. Styling and component variants belong to each application.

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

Pass the API origin without `/api`. The client sends the immutable workspace key and site slug, with `main` selected when the site is omitted. `listRecords` reads a published site collection. `listProjectRecords` reads an explicitly shared published project collection when the API has enabled it. Both paginate and cache reads for a build and verify the published response shape. Requests omit credentials. Keep private and personalised reads within authenticated runtime handlers. The lower-level `createContentClient` supports injected fixture transport for offline demonstrations.

## Website runtime

```ts
import { createWebsiteClient } from "@three-acts/sdk";

const website = createWebsiteClient({ workspace: "acme", site: "shop" });
const { features } = await website.site.features();

if (features.includes("forms")) {
  await website.forms.submit({ form: "newsletter", email: "reader@example.com", consent: true });
}
```

The browser client defaults to the same-origin `/api` proxy. An explicit remote `baseUrl` includes the API path, for example `https://api.example.com/api`. Use HTTPS for remote endpoints. HTTP on localhost and loopback addresses supports local development. The API validates the selected workspace/site and caller independently. The identifiers are public routing information.

- `auth` exposes `signIn`, `signUp`, `restore` and `signOut`. Browser sessions are scoped to the configured API, workspace and site. Set `storage: null` for in-memory session storage.
- `account` exposes `get` and `update` using the active shopper session.
- `commerce` exposes product and review reads, review submission, discount validation, quotes, checkout and shopper orders. The shared API calculates the quote. The same route contracts and response types are available from the commerce subpath.
- `forms.definition` reads an enabled site's published custom form definition. `forms.submit` accepts built-in forms and typed custom fields. Local validators and React hooks provide input feedback. The API applies the published site's validation rules.
- When a quote reports `payment.mode === "hosted"`, use `commerce.startCheckout` with an application-generated UUID v4 idempotency key. Keep the same key for a retry of the same request and for `commerce.getCheckoutStatus` on the same attempt. A pending result may include the approved provider redirect. Redirect arrival alone is insufficient to verify payment. Use the headerless legacy `commerce.checkout` path for a quote without hosted mode; the API rejects a hosted attempt after a payment configuration downgrade.

The client honours `AbortSignal` for transport calls and `commerce.quote`. `ApiRequestError` exposes `kind`, `code`, `status` and `details`. Common kinds include `network`, `timeout`, `aborted`, `unreadable` and `api`. Pass `getAuthToken` to `createApiClient` for Source REST endpoints with an explicit user session. Configure the scoped API URL before attaching a bearer. Requests reject redirects.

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

Create this Node-only client per request. Obtain `requestUserToken` from the application's authenticated request context. The client sends the request's bearer without persisting it. The API retains session signing, provider credentials and privileged operations.

## Develop and release

```sh
npm ci
npm run build
npm test
```

Build and test generate local wire sources from the public API revision recorded in `contracts.lock.json`. The API holds the canonical wire types and pure codecs. For concurrent API work, set `THREE_ACTS_API_CHECKOUT` to the checkout under test. Production packaging uses the pinned Git revision.

Prepare a distribution from clean, reviewed SDK and API checkouts. Install the API's npm dependencies before staging.

```sh
npm run stage:release -- ../three-acts-api ../platform-release
```

Staging checks the API revision, builds the SDK and the Source-only Authoring package, and generates the digest locks for both consumers. The Authoring package supports the existing Source editor and local preview. Web installs the SDK and keeps its own template sample data. The public API uses its source contracts directly.

Publish the SDK source tag in this private repository and attach those exact archives to its GitHub release. Copy the generated `platform-release.source.json` or `platform-release.web.json` to the corresponding consumer as `platform-release.json`, run its installer, and update the exact package versions and npm lockfile together. Verify the consumer from a clean checkout. Incompatible route, payload or authorization changes need a versioned contract and migration plan.

See the platform repositories for API setup, Source authoring, and the Astro site workflow.

- [Three Acts API](https://github.com/Three-Acts/three-acts-api)
- [Three Acts Source](https://github.com/Three-Acts/three-acts-source)
- [Three Acts Web](https://github.com/Three-Acts/three-acts-web)

### Using 0.3.0 in a custom website

Use the same API base URL, workspace and site in every widget. In a browser, `websiteSessionStore({ baseUrl, workspace, site })` from `@three-acts/sdk/auth` shares the default session with `createWebsiteClient`. Passing an explicit storage implementation or `null` opts out of the shared browser instance. Server calls never reuse a browser singleton. Websites previously using the template's older storage key require a fresh sign-in.

- `client.auth.resetPassword(token, password)` consumes an invite or reset link. Read the token from the URL fragment and immediately remove it from browser history. The Web template includes the complete recovery page.
- `client.forms.submit(answers, key)` accepts a UUID v4. Reuse that key and the same body if the first response was lost. For React, `useConfiguredForm({ apiFetch, definition })` accepts a definition from `client.forms.definition(id)`, supplies its revision and exposes server errors by field. Refresh the definition after `form_changed`.
- For a custom storefront use `commerce.quote` before rendering a provider's methods. Keep one attempt key through `commerce.startCheckout` and `commerce.getCheckoutStatus`. Use only the API's confirmed status for fulfilment. Configuring another payment processor requires an API adapter. Server credentials stay in the site's backend configuration.
