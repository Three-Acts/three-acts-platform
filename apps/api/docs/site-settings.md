# Site settings saved in Source

Source can hold a site's prices, its email sender, what a sale sends and where its reports come from, so the site doesn't need its own environment variables for them. A saved section replaces the environment's values for that section. The two are never mixed.

Source stores no keys. A payment provider and its keys belong to the [website](finance.md). Email always goes through the agency's account.

| Section | Who can change it | Environment values it replaces |
| --- | --- | --- |
| `shop` | Anyone who manages the workspace's sites | `SHOP_PRICING` |
| `email` | Agency owners and admins | `EMAIL_FROM`, for this site's own emails |
| `analytics` | Agency owners and admins | `GA4_PROPERTY_ID` |
| `orderEmails` | Anyone who manages the workspace's sites | None |

## API

`GET` and `PATCH /api/cms/agency/workspaces/<key>/sites/<site>/config`

```json
{
  "version": 4,
  "shop": { "currency": "ZAR", "vatRate": 0.15, "pricesIncludeVat": true, "shipping": {} },
  "email": { "from": "Shop <orders@example.com>", "replyTo": "help@example.com" },
  "analytics": { "propertyId": "412345678" },
  "analyticsAccount": "reports@example.iam.gserviceaccount.com",
  "orderEmails": {
    "confirmation": { "on": true, "message": "We pack on Fridays.", "replyTo": "help@example.com" },
    "alert": { "on": true, "recipients": ["orders@example.com"] }
  },
  "sending": { "ready": true, "replyTo": "help@example.com" },
  "source": { "shop": "stored", "email": "stored", "analytics": "stored", "orderEmails": "stored" }
}
```

`shop`, `email` and `analytics` hold the values in use, or `null`. `analyticsAccount` is the address that needs access to the property. See [analytics](analytics.md). `source` is `stored`, `environment` or `none`. Someone who isn't an agency admin doesn't get `email`, `analytics` and `analyticsAccount`. `orderEmails` and `sending` are there for a site with a shop on [shared Source](cms/shared-source.md). `sending` says whether the site can send email, and where an answer goes unless `orderEmails` says otherwise.

A change sends `expectedVersion` and one or more sections. Each section is replaced as a whole. `null` clears it, and the environment's values apply again. See [site pricing](site-pricing.md) for the `shop` fields.

| Code | Meaning |
| --- | --- |
| `403 forbidden` | You can't manage this site, or you sent `email` or `analytics` without being an agency admin. |
| `409 config_changed` | Someone else saved first. Load the settings again. |
| `422 invalid` | A value isn't valid, or a name isn't supported. |

## Email

A saved sender is used for emails from that site, such as form replies and shopper account links. `from` is an address, or a name with an address. `replyTo` is optional.

Emails go out with the agency's `RESEND_API_KEY`, so verify the sender's domain in the agency's Resend account first. Otherwise Resend refuses them. Set `EMAIL_PROVIDER=resend` on the API too.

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
