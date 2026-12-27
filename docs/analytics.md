# Analytics

Websites send visits and events straight to the provider chosen in Source. Source shows Google Analytics reports to the people who work on the site. This API reads them and stores nothing.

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

1. In Google Cloud, create a service account and turn on the Google Analytics Data API. It needs no roles.
2. Set `GA4_SERVICE_ACCOUNT` on the API to the account's JSON key, on one line. One account serves every site.
3. In Google Analytics, give the account's email address **Viewer** access to the site's property.
4. In Source, enter the property ID under **Settings → Analytics & SEO**. It is a number, not the `G-` Measurement ID.

Only agency owners and admins can set the property, because the service account can read every client's reports. A site outside the agency directory uses `GA4_PROPERTY_ID` with its own [prefix](cms/client-workspaces.md).

Only Google Analytics has reports here. With Tag Manager, they work once the container sends the events to a GA4 property.

## Read a report

`GET /api/cms/analytics?report=pages&from=2026-03-01&to=2026-03-31&filter=country:France`

Any signed-in person with access to the website can read its reports. `report` is one of [`ANALYTICS_REPORTS`](../src/contracts/analytics/index.ts), which also lists its columns. Days are inclusive, in the property's time zone, for up to two years. `filter` can be repeated with `page`, `source`, `country`, `device` and `language`.

The answer is `{ report, from, to, rows }`. The overview adds `totals`, and `previous` for the same number of days before. `more` means Google had more than 1,000 rows. A report is reused for five minutes.

| Code | Meaning |
| --- | --- |
| `400 invalid_query` | The report, period or filter isn't supported. |
| `404 feature_disabled` | Analytics is turned off for this website. |
| `429 analytics_busy` | The property used up its Google quota. Try again in an hour. |
| `502 analytics_no_access` | The service account can't read this property. |
| `502 analytics_unavailable` | Google didn't answer. |
| `503 analytics_not_connected` | The property or the service account is missing. |
