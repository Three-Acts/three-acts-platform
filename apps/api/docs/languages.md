# Languages

A website has one default language and up to ten others. Every other language has its own address, such as `/fr/about`, and is built from the same published content.

## Settings

They are in **Settings → Languages** in Source.

| Field | Meaning |
| --- | --- |
| `locale` | The default language, such as `en_ZA`. It also sets how dates and prices appear. It never converts money. |
| `languages` | The other languages, such as `fr, de`, in the order visitors see them. |
| `languageRules` | How a new visitor is matched to each other language. See below. |
| `languagePicker` | Off by default. On, the website shows a menu to change the language. |

Each language is one more build of the whole website.

Which languages a site can have never depends on the browser or server. `LANGUAGES` in the [contract](../src/contracts/content/languages.ts) holds the ones Source offers, with their names, and the list under it the others that the API accepts, each in any region. Add a missing language there. Chrome, for one, knows neither isiXhosa nor isiZulu, so don't check a language with `Intl.*.supportedLocalesOf` or name one with `Intl.DisplayNames` alone.

### Language rules

`languageRules` holds one rule for each language that doesn't simply follow the browser:

```json
{ "fr": { "by": "either", "countries": ["FR", "BE"] }, "ja": { "by": "never" } }
```

| `by` | A new visitor gets the language when |
| --- | --- |
| `browser` | Their browser asks for it. This is the default, so it is not stored. |
| `country` | They are in one of its countries, whatever their browser says. |
| `either` | Their browser asks for it. Failing any match, they are in one of its countries. |
| `both` | Their browser asks for it and they are in one of its countries. |
| `never` | They choose it or follow a link to it. |

Countries are two-letter codes. The website decides in the visitor's browser and never changes a page's text there: every language is already built. Its own guide describes the order in which rules apply.

## How translations are stored

Every published collection with words or media in it has one reserved text field, `translations`:

```json
{ "fr": { "title": "Tasse", "description": "Une tasse bleue" }, "zh-Hant": { "title": "杯子" } }
```

- Languages use canonical tags. Fields use their own keys and the same stored form as the original.
- Text, rich text, images, video, files and links can differ. Slugs, SKUs, handles, prices, choices, dates and links between records are shared. `isLocalizable` in the [contract](../src/contracts/cms/translations.ts) decides.
- A field of a site's own collection can set `"localized": true` on a number, choice or date, or `"localized": false` to share text. Sharing a field that was translated takes effect for each item when it is next published. The key `translations` is reserved.
- A translated value follows the rules of its field, except that none is required. An empty one is not stored, so the visitor reads the original.
- An import that updates items adds to this field. A file with one language changes that language and leaves the others, and an empty text removes that one translation. A saved item replaces the whole field.
- All languages of an item are saved, published, scheduled and restored together.

A refused value is reported as `translations.<language>.<field>`.

## Where an item is available

`localizeValues` gives a website the values for its language, field by field. An item also reports the `languages` in which all of its main text is translated: the title and body of an article, for example. Search engines are only sent to those. Anything else still opens in the other language, shows the original where there is no translation, and names the default address as the one to index.

Orders, emails, receipts and form questions use the default language.

## Upgrading

Shared sites are updated by the [database updates](cms/database-updates.md). Apply `20261227053956_languages.sql` to each dedicated database **before** deploying this API. Until then everything else keeps saving and publishing, and saving a translation names the missing migration. A website that used the FAQ pilot shows its translated questions as ordinary ones until it is applied.

The migration also replaces the earlier FAQ pilot. It copies each translated question into the question it translates, and keeps the old rows as withdrawn. A question whose translation had unpublished changes becomes a draft, so review and publish those. After the website is updated, `/faq/fr` redirects to `/fr/faq`. A website that still uses an older SDK loses `/faq/fr` at its next build, so update both together.
