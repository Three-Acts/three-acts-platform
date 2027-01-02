# Site settings saved in Source

Source holds a site's prices, its email sender, what a sale sends, where its reports come from and how the site is set up. In production, with the agency database, the API reads them from Source alone. Locally and on an isolated preview, environment variables fill in for a section that isn't saved. The two are never mixed.

Source stores no keys. A payment provider and its keys belong to the [website](finance.md). Email always goes through the agency's account.

| Section | Who can change it | Local variables it replaces |
| --- | --- | --- |
| `shop` | Anyone who manages the workspace's sites | `SHOP_PRICING` |
| `email` | Agency owners and admins | `EMAIL_FROM`, for this site's own emails |
| `analytics` | Agency owners and admins | `GA4_PROPERTY_ID` |
| `orderEmails` | Anyone who manages the workspace's sites | None |
| `setup` | Agency owners and admins | See [setup](#setup) |

## API

`GET` and `PATCH /api/cms/agency/workspaces/<key>/sites/<site>/config`

```json
{
  "version": 4,
  "shop": { "currency": "ZAR", "vatRate": 0.15, "pricesIncludeVat": true, "shipping": {} },
  "email": { "from": "Shop <orders@example.com>", "replyTo": "help@example.com" },
  "analytics": { "propertyId": "412345678" },
  "analyticsAccount": "reports@example.iam.gserviceaccount.com",
  "googleClientId": "1234.apps.googleusercontent.com",
  "orderEmails": {
    "confirmation": { "on": true, "message": "We pack on Fridays.", "replyTo": "help@example.com" },
    "alert": { "on": true, "recipients": ["orders@example.com"] }
  },
  "setup": { "responders": ["desk@example.com"], "savedCart": true },
  "sending": { "ready": true, "replyTo": "help@example.com" },
  "source": { "shop": "stored", "email": "stored", "analytics": "stored", "orderEmails": "stored" }
}
```

`shop`, `email` and `analytics` hold the values in use, or `null`. `analyticsAccount` is the address that needs access to the property, and `googleClientId` is what Source signs in to Google with to give it. See [analytics](analytics.md). `source` is `stored`, `environment` or `none`. Someone who isn't an agency admin doesn't get `email`, `analytics`, `analyticsAccount`, `googleClientId` and `setup`. `orderEmails` and `sending` are there for a site with a shop on [shared Source](cms/shared-source.md). `sending` says whether the site can send email, and where an answer goes unless `orderEmails` says otherwise.

A change sends `expectedVersion` and one or more sections. Each section is replaced as a whole. `null` clears it. See [site pricing](site-pricing.md) for the `shop` fields.

| Code | Meaning |
| --- | --- |
| `403 forbidden` | You can't manage this site, or you sent `email`, `analytics` or `setup` without being an agency admin. |
| `409 config_changed` | Someone else saved first. Load the settings again. |
| `422 invalid` | A value isn't valid, or a name isn't supported. |

## Setup

What the agency sets up once for a site. There is no page for it in Source. Use the API, or ask an agent to use the `get_site_config` and `update_site_config` tools. Every part is optional, and a part left out is removed.

| Part | What it does | Local variable |
| --- | --- | --- |
| `automations` | What happens when a form, account or order arrives. See [website activity](site-automation.md). | `SITE_AUTOMATIONS` |
| `responders` | Up to 20 editors who can read and answer form messages without being administrators. | `FORM_RESPONDERS` |
| `canonicalOrigin` | The public address, when the site deliberately advertises another one than the address that serves it. | `PUBLISH_CANONICAL_ORIGIN` |
| `previewOrigin` | The server that [renders private drafts](cms/saved-preview.md). | `DRAFT_PREVIEW_ORIGIN` |
| `briefs` | Visitors can [attach a PDF](cms/inquiry-briefs.md) to the inquiry form. | `INQUIRY_BRIEFS` |
| `savedCart` | A signed-in shopper's [cart follows them](saved-carts.md). | `SHOP_SAVED_CART` |
| `privateFiles` | Editors can keep [private files](media.md#private-files). | `R2_PRIVATE_MEDIA` |

Addresses start with `https://` and have no path. Source never stores a secret for any of these. It works them out from `SOURCE_STAGING_KEY`, and [so can you](cms/shared-source.md#credentials-derived-from-source_staging_key).

### What a project's websites share

`GET` and `PATCH /api/cms/agency/workspaces/<key>/projects/<project>/setup`, or the `get_project_setup` and `update_project_setup` tools. Agency owners and admins only. A part left out keeps its value, and `null` stops sharing.

```json
{
  "content": { "sourceSite": "shop", "collections": ["articles", "authors"] },
  "shop": { "sourceSite": "shop", "memberSites": ["portal"] }
}
```

See [shared content](project-content.md) and [shared shops](project-commerce.md) before you turn either on.

## Email

A saved sender is used for emails from that site, such as form replies and shopper account links. `from` is an address, or a name with an address. `replyTo` is optional.

Emails go out with the agency's `RESEND_API_KEY`, so verify the sender's domain in the agency's Resend account first. Otherwise Resend refuses them.

A site without a saved sender uses the agency's. Invitations and editor emails always do.

## Order emails

A shop on shared Source sends two emails when an order is paid, whichever way the payment is confirmed. Both are set in **Settings → Emails**, which also shows a preview.

| Email | Goes to | Until someone saves |
| --- | --- | --- |
| `confirmation` | The buyer. It has the items, the total, the address and the order number. | On |
| `alert` | Up to 5 `recipients`, one email each. It adds the buyer's contact details and note. Reply goes to the buyer. | Off. It needs an address first. |

- `message` replaces the first sentence of the confirmation, up to 1,000 characters.
- `replyTo` is where a buyer's answer goes. Without it, that is the site's own `email.replyTo` or `email.from`. A site that uses the agency's sender has neither, so the email points to the website instead of inviting an answer.
- The sender shows the published Site name, unless the site's saved sender has a name of its own.
- Every amount comes from the saved order. An address that can open orders in Source gets a link to the order.
- They aren't part of the limit on form emails. A test payment, a refund and a change of status send nothing.
- Each email goes out once. Only one that was sent without a sign of it, and is tried again after more than a day, can arrive twice. See [website activity](site-automation.md#order-emails) for what happens when one fails.
