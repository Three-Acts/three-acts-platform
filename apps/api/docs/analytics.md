# Analytics

Websites send visits and events straight to the provider chosen in Source. Source shows Google Analytics reports to the people who work on the site. Reports are read from Google Analytics, and annotations are kept there. The one number that comes from the platform itself is how many forms were sent.

## What a website records

The events in [`ANALYTICS_EVENTS`](../src/contracts/analytics/index.ts) are the same for every website and need no setup in Google Analytics 4, Plausible or Fathom. With Tag Manager, each event reaches the data layer under the same name, and the container decides what to do with it.

`analyticsTracking` in the site settings decides when:

| Value | Meaning |
| --- | --- |
| `ask`, or empty | Nothing is loaded or sent until the visitor agrees. |
| `always` | Recording starts straight away. Visitors can opt out in the footer, and a browser that sends Global Privacy Control is left out. |
| `off` | Nothing is recorded. The API also withholds the provider from the website. |

Whether a site may record without asking depends on where its visitors are. That is the site owner's decision.

A Tag Manager container can run any script on the website, so only a site administrator can choose one.

## Connect the reports

1. In Google Cloud, create a service account and turn on the Google Analytics Data API and the Google Analytics Admin API. It needs no roles in Google Cloud.
2. Set `GA4_SERVICE_ACCOUNT` on the API to the account's JSON key, on one line. One account serves every site.
3. In Google Analytics, give the account's email address the **Editor** role on the site's property. Reports also work with Viewer, but annotations can then only be read.
4. In Source, enter the property ID under **Settings → Analytics & SEO**. It is a number, not the `G-` Measurement ID.

Steps 3 and 4 are one press of **Connect with Google** once the API has `GOOGLE_CLIENT_ID`. An Administrator of the property signs in, chooses it, and Source's account becomes its Editor. Google's own form often refuses a service account's address as "not a Google Account", and this way doesn't use it. The sign-in lasts an hour, stays in the browser, and is never stored or sent to the API.

To set that up, in the service account's Google Cloud project:

1. Under **Google Auth Platform**, set up the app with an **External** audience and publish it. Until Google verifies it, people see a warning first, and 100 people can connect in total.
2. Under **Data access**, add the scopes `analytics.readonly` and `analytics.manage.users`.
3. Under **Clients**, create a **Web application** with Source's address as an authorized JavaScript origin. It needs no redirect address, and its secret isn't used.
4. Set `GOOGLE_CLIENT_ID` on the API to the client's ID, which is public.

Only agency owners and admins can set the property, because the service account can read every client's reports. A site outside the agency directory uses `GA4_PROPERTY_ID` with its own [prefix](cms/client-workspaces.md).

Only Google Analytics has reports here. With Tag Manager, they work once the container sends the events to a GA4 property.

`GET /api/cms/analytics/property` answers `{ id, name }` for the connected property, with its name in Google Analytics.

## Read a report

`GET /api/cms/analytics?report=pages&from=2026-03-01&to=2026-03-31&filter=country:France`

Any signed-in person with access to the website can read its reports. `report` is one of [`ANALYTICS_REPORTS`](../src/contracts/analytics/index.ts), which also lists its columns. A column marked `hidden` starts out hidden in Source. Days are inclusive, in the property's time zone, for up to two years. `filter` can be repeated with `page`, `source`, `country`, `device` and `language`.

The answer is `{ report, from, to, rows, before }`. `before` has the same rows, in the same order, for the same number of days before `from`. A row that had nothing then is empty. The overview adds `totals`, and `previous` for the days before. `more` means Google had more than 1,000 rows. A report is reused for five minutes.

[`ANALYTICS_BREAKDOWNS`](../src/contracts/analytics/index.ts) are short lists about one form or one landing page, such as `report=form-countries&filter=form:contact` or `report=landing-sources&filter=landing:/shop`. That filter is required, and only breakdowns take it.

`trafficKind` sorts a visit's source and medium into search, direct, links, email and AI chat. Google's own AI label leaves some chats out, so the addresses of the best-known ones count too. A visit from a chat's phone app often has no address and counts as direct.

## Count form submissions

Google Analytics never hears of a form whose sender refused tracking, ignored the question or blocks the script. So the `submissions` in `overview` and `submissions` are the platform's own count: every message it kept, without spam. The answer then has `forms`:

| Field | Meaning |
| --- | --- |
| `total`, and `byForm` by form name | The [`FormCheck`](../src/contracts/analytics/index.ts): `submissions`, `spam`, `provider` (what Google counted), `missed` by reason, `spamCounted` (spam that Google counted) and `extra` (only in Google, such as a message deleted here since). |
| `zone` | The time zone the days are in. It is the property's own, or the reader's (`zone=Africa/Johannesburg` in the request) while Google can't be read. A zone the API doesn't know counts as UTC. |

`submissions - missed + spamCounted + extra` is always `provider`. The `submissions` report also gets the columns `missed`, `spam` and `provider`. `submissionRate`, `starts` and `completed` stay Google's, because only it knows about visits.

| `missed` | From |
| --- | --- |
| `refused`, `unanswered`, `blocked`, `unrecorded` | The website, which says beside each form whether analytics recorded the page: `POST /api/forms/submit?analytics=refused`. The word is stored with the submission as `analytics`, and says nothing else about the visitor. |
| `unknown` | What is left. Google can take two days to finish a day, and a robot that skips the page gives no reason. |

- A test message counts until someone deletes it. A booking that staff add doesn't count.
- With a filter there is no `forms`, and `submissions` is what Google counted: a form doesn't say which country, device or page it came from.
- When Google can't be read, these two reports still answer, with only the platform's count and the reason in `unavailable`.
- The count is read for each request, so a message marked as spam leaves it at once. Google's part is reused for five minutes.

A shared site needs [019](../schema/shared/019_submission_counts.sql). Until it has run, both reports show Google's numbers as before.

## Annotations

An annotation is a note on one day, or on several, such as a redesign. A person adds it in Source, or an agent with the [MCP tools](../tools/source-mcp/README.md). They are the property's own annotations in Google Analytics, so they also show there.

| Request | Answer |
| --- | --- |
| `GET /api/cms/analytics/annotations?from=2026-03-01&to=2026-03-31` | The annotations that touch these days, each `{ id, title, description, from, to?, fixed? }`. |
| `POST /api/cms/analytics/annotations` with `{ title, from, description?, to? }` | The new annotation. |
| `PATCH /api/cms/analytics/annotations/:id` with the same fields | The changed annotation. Send every field. |
| `DELETE /api/cms/analytics/annotations/:id` | `{ id }` |

A title has up to 60 characters and a description up to 150. Google doesn't say who added an annotation. It adds some itself: those are `fixed` and can't be changed or deleted. Google's API for annotations is still an alpha version.

## Refusals

| Code | Meaning |
| --- | --- |
| `400 invalid_query` | The report, period or filter isn't supported. |
| `400 validation_error` | The annotation is incomplete, too long or refused by Google. |
| `404 feature_disabled` | Analytics is turned off for this website. |
| `404 not_found` | The annotation was already deleted. |
| `429 analytics_busy` | The property used up its Google quota. Try again in an hour. |
| `502 analytics_no_access` | The service account can't read this property. |
| `502 analytics_read_only` | The service account can read annotations but not change them. It needs the Editor role, and the Admin API must be on. |
| `502 analytics_unavailable` | Google didn't answer. |
| `503 analytics_not_connected` | The property or the service account is missing. |
