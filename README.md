# Three Acts SDK

`@three-acts/sdk` gives Three Acts sites and Source one typed client for the shared platform. API routes enforce access, validate writes, calculate quotes, and decide which site features are available. The SDK handles transport, sessions, public content reads and presentation helpers.

## Install

Install the approved SDK archive from the platform release. Commit the exact archive and refresh the consumer lockfile together. Node.js 22 or later can install and run the SDK. Three Acts platform applications use Node.js 24.

```sh
npm install ./vendor/three-acts-sdk-0.1.0.tgz
```

Use subpath imports for narrowly scoped code, such as `@three-acts/sdk/content` for build-time pages, `@three-acts/sdk/commerce` for commerce types and presentation helpers, or `@three-acts/sdk/forms/react` for React forms. The React entry points have an optional React 19 peer dependency. The other entry points can be used without React.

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
- `forms.submit` sends the public form contract. `validateSubmission` and the React hook provide local input feedback. API validation remains authoritative.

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
npm pack
```

`npm pack` compiles JavaScript and declarations. Refresh the Source and Web vendor copies and their lockfiles from the same build. The API imports the release's allowlisted platform contracts, which keep its public repository independent of the private SDK client package. Review contract changes with examples and integration evidence against the API. Additive changes may preserve the current API path. Introduce a versioned contract and migration plan before an incompatible route, payload, or authorization change. Assign each redistributed archive a version and keep its integrity pinned in the consumer lockfile.

See the platform repositories for API setup, Source authoring, and the Astro site workflow.

- [Three Acts API](https://github.com/Three-Acts/three-acts-api)
- [Three Acts Source](https://github.com/Three-Acts/three-acts-source)
- [Three Acts Web](https://github.com/Three-Acts/three-acts-web)
