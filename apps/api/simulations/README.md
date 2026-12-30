# Simulated websites

Runs a private copy of the hosted platform and lets simulated people use it: agency staff, client editors and visitors, on good and bad connections. Nothing leaves the machine and no account is needed.

It needs Node.js 24, PostgreSQL and a [PostgREST](https://github.com/PostgREST/postgrest/releases) binary.

```sh
export LAB_DIR=/tmp/three-acts-lab POSTGREST=/path/to/postgrest
bash simulations/lab.sh start      # also stop, restart, status
cd simulations
RUN=first node run.mjs 1 196 24    # websites 1 to 196, 24 at a time
python3 report.py $LAB_DIR/runs/first
```

Use a new `RUN` name each time, because a website's address can only be used once. The same numbers give the same websites, people and connections, so two runs can be compared.

| File | What it does |
| --- | --- |
| `lab.sh`, `gateway.mjs`, `api.ts`, `websites.mjs` | PostgreSQL, PostgREST, three API processes behind one address, and stand-ins for Vercel, email and the built websites |
| `blueprints.mjs` | 49 kinds of website, all fictional |
| `client.mjs` | A person with a connection that can be slow or lose requests and answers |
| `scenarios.mjs` | What people do, and what must be true afterwards |
| `run.mjs`, `report.py` | Runs many websites and sums up the logs |
| `pressure.mjs` | `agency crowd one-address large closing outages`: thousands of items, many people at once, and services that stop |
| `release.sh` | `[rounds] [crash]`: replaces the API processes one after another while other simulations run. With `crash` they die in the middle of a request, so start those simulations with `CRASHES=1` |
| `odd.mjs`, `odd-content.mjs` | Input that people really type or paste. It prints the answers to read. |
| `agent.mjs` | An AI agent that fills in Source's tools carelessly |
| `browser-site.mjs`, `browser.mjs` | A finished website, then Source in a browser: two editors, lost connections, random clicks (`monkey:<seed>`) |
| `serve-website.mjs`, `visit.mjs` | A website built from the template, used by a visitor on a phone |

`browser.mjs` needs Source running against `http://127.0.0.1:5300`, and Playwright.

To preview drafts, run the template's `npm run preview:drafts` with `DRAFT_PREVIEW_PORT=5321` and write `<workspace>--<site>` to `$LAB_DIR/preview-site`.

To switch something off while people work, create a file in `$LAB_DIR`: `database-outage`, `email-outage`, or `build-behaviour` with `fail`, `outage` or a number of seconds. `outages` in `pressure.mjs` affects everyone, so don't run it beside other simulations.

Schedules, media storage, draft previews, domains and real payment providers aren't simulated.
