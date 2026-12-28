# Cross-repository verification

Run the suite on Node 24 from the repository root. It uses the HTTP API, Source's installed management client and SDK, and builds three websites from a fresh copy of the Web template.

## Install and run

Source and the SDK come from this repository. Check out Three Acts Web beside it for the website builds. From the repository root:

```sh
npm ci
npm run build:packages
npm run test:integration -w @three-acts/api
THREE_ACTS_BROWSER=1 npm run test:integration -w @three-acts/api
bash apps/api/integration/postgres.sh
```

Set `THREE_ACTS_WEB_CHECKOUT` if Web is somewhere else. The Web fixture copies its files into a disposable directory, runs its release installer, and runs `npm ci` inside that copy. Standard npm access or a populated npm cache is required. To test an unpublished SDK there, set `THREE_ACTS_RELEASE_DIR` to a directory holding every archive named in Web's `platform-release.json`, each matching its pinned SHA-256.

The browser command uses the Chrome installation and the Playwright dependency from Source. Set `CHROME_CHANNEL` to the installed Chromium channel if different. With no browser flag, the suite still builds and serves the website configurations and runs the HTTP API checks. PostgreSQL verification requires the local `initdb`, `pg_ctl` and `psql` commands.

## What the checks exercise

- Both health response contracts and the legacy enquiry route's preflight, rejection and unavailable responses on the same API process.
- Organisation roles, project management, explicit project publication and website-specific live and draft content.
- Site schema discovery and publication through Source's management client and the SDK, including relationships between custom collections and private configurable form submissions.
- Website capability settings changed through the Source client, enforcement in the API, and a Web build that rejects capabilities inconsistent with the API.
- Source publishing through its REST backend, a scoped deployment hook and polling against a loopback Vercel-compatible fixture.
- Scoped forms, account registration and update, protected orders, API-priced quotes, checkout with mock payments and stock updates. An opted-in project shares authenticated customer and order records across its assigned websites. Website bearer scopes and unlinked websites remain separate.
- API-selected marketing, account-only and transactional builds. Chrome exercises account and checkout interactions against the built HTML and live local API. The generated marketing HTML and sitemap remain available after the API stops.
- Disposable PostgreSQL grants, migration order, site schema generation, draft and live snapshots, Finance reservations, idempotent settlement and order protection.

Fixtures use loopback ports and disposable data. Provider responses and mock payments verify application contracts. Hosted deployment and live-provider acceptance use separate verification.
