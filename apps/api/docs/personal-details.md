# Deleting a person's details

A site administrator deletes what one website holds about a person from **People** (the person's own page, or **Delete someone's details** for anyone else), or from the **Form options** menu in **Forms**. The second way also works on a website without accounts. Source looks the person up by email address, shows what goes and what stays, and then deletes exactly that.

There are two deletes.

| | Everything except their orders | Only their sign-in |
| --- | --- | --- |
| When | Someone asks for their details to be deleted | A business that must keep the rest by law |
| Sign-in and saved cart | Deleted | Deleted |
| Customer profile | Deleted | Stays |
| Form submissions with their files, and bookings | Deleted. A booking's time opens up again, and nobody is emailed | Stay |
| Product reviews | Deleted | Stay |
| The name, contact details and items of an unpaid checkout | Deleted | Cleared 30 days after it ended |
| The ads and pages that brought them, on orders and open payments | Deleted | Stay |
| Notifications that still had to send those details | Never sent. Emails about a paid order still are | Sent as usual |
| Orders | Stay, with the name, contact details and address on them | Stay |
| Signing up again with the same address | Possible, unless an older order isn't linked to a verified account | Not possible |

## What stays either way

* **Open payments** keep the whole order, with the name, contact details and address, until they end. A paid one becomes an order. An unpaid one keeps them for 30 days, or only the name, email and items once the provider has ruled out a payment, unless the person is deleted again. A late payment keeps those until somebody has handled it in Orders.
* **Other submissions with the address in the text** are listed with their form, date and sender, for somebody to check. A submission counts as the person's own only when its email field holds exactly that address.
* **Another website's records.** Each website is deleted from by itself. Where a website uses another one's shop, the account and orders are there, and Source names it.
* **A paid membership's subscription.** Source never charges or cancels one, so end it with the payment provider.
* **Copies outside Source:** emails already sent, exported files, tools that received a webhook, and database backups until they expire.
* Places reserved through [live data](live-data.md) stay taken. They hold only an account ID, which no longer leads to anyone.

## API

Both routes need a site administrator, and take the address in the body so that it never reaches a URL or a log.

* `POST /api/cms/people/details` with `{ "email" }` returns what the website holds, as counts, dates and field names, with a `revision`.
* `POST /api/cms/people/details/delete` with `{ "email", "revision" }` deletes it. If anything was added, changed or removed since, it answers `409 conflict` and deletes nothing.

The shared database needs [021](../schema/shared/021_delete_person.sql), which deletes everything in one transaction. Until then the delete answers `503 people_not_installed`. A website with its own database needs [the site migration](../schema/migrations/20261231090000_forget_unpaid_checkouts.sql). It deletes record by record, the profile last. If that stops halfway it answers `503 people_partly_deleted`, and the same steps finish it. `503 people_unconfirmed` means that no answer came back, so look the person up again.
