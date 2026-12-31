# Stock, prices and discount codes

Apply `20261212102021_sellable_products.sql` to each selling site's UTF-8 PostgreSQL database before enabling checkout. Use a quiet period with imports, edits and checkout paused. The migration needs ICU root casing (`und-x-icu`). This preserves non-ASCII codes, including expansions such as Straße → STRASSE. The API stores a single uppercase key with surrounding whitespace removed. Internal spaces are significant. The database rejects unnormalised writes.

If validation stops the migration, the transaction rolls back. Check the database against the site's configured store. Use the reported record IDs in Source to correct these issues before retrying.

- For a duplicate code, review each promotion's dates, limits, value and advertised code. Keep the intended promotion on that code and rename the others. Pausing a promotion does not release its code. Do not merge usage counts or delete a record referenced by a checkout.
- For a price, choose the intended selling price between 0 and 999999.99 with at most two decimal places. For inventory, reconcile stock with active reservations and enter a nonnegative whole count. Correct the version indicated in the error. A live correction requires reviewing and publishing the product. Preserve any unrelated draft work first.
- Rerun until validation succeeds. A product can have more than one problem. File-backed demos need the same review of working and published versions. The API refuses ambiguous redemptions and keeps invalid offers unavailable.

## One stock count

Apply `20261231074500_product-stock.sql` to each dedicated site database before deploying the API that uses it. Shared shops get it with the [database updates](cms/database-updates.md).

A product has one count, for the saved item and its live copy. Sales, cancelled orders and restocks change it at once, without a publish. In stock, low stock (5 or fewer) and out of stock follow it. Set 0 to stop sales. Pre-order and Discontinued are chosen by staff and wait for a publish, like the price and the text. A live preorder takes no stock.

A sale never makes an open editor or a reviewed publish out of date, and stock alone never makes an item a draft. When a save carries a new count, Source also sends `stockFrom`, the count it last read, and the API adds the difference to the count at that moment, never below 0. Without `stockFrom`, for an import or an agent, the number sent becomes the count. An empty Stock cell imports as 0 for a new product and leaves the count alone in an update by SKU.

A product without a price can be saved and imported as a draft. It can't be queued or published until it has one. A price of 0 is free.
