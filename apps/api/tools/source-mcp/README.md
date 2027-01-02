# Three Acts Source

The MCP server identifies itself as **Three Acts Source** with the ID `three_acts_source`. It has the same workspace membership and site permissions as the person who connects it. Keep unrelated MCP connections under their own IDs.

## Connect

Give your agent this line:

> Add the Three Acts Source MCP from https://api.threeacts.dev/api/mcp

It opens Source in your browser. Sign in if you aren't already, then select **Allow**. The agent renews its own access after that. You approve again only if it hasn't been used for 90 days, or after you sign out of Source or change your password: both disconnect every agent you connected.

To do it yourself, run one of these. Codex opens the browser straight away.

```sh
codex mcp add three_acts_source --url https://api.threeacts.dev/api/mcp
```

```sh
claude mcp add --transport http three_acts_source https://api.threeacts.dev/api/mcp
claude mcp login three_acts_source
```

Any MCP client with OAuth support works the same way. [How the connection works](#how-the-connection-works)

## Connect without a browser

For a script or the standalone stdio client, use a Source session token in `SOURCE_SESSION_TOKEN`. Get one in the terminal that will start the client. The password is read from a hidden prompt, so it never becomes an argument or part of the shell history. This works in bash and zsh.

```sh
printf 'Source email: '; read -r email
printf 'Source password: '; read -rs password; echo
export SOURCE_SESSION_TOKEN="$(SOURCE_EMAIL="$email" SOURCE_PASSWORD="$password" node -e '
const { SOURCE_EMAIL: email, SOURCE_PASSWORD: password } = process.env;
fetch("https://api.threeacts.dev/api/auth/sign-in", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, scope: "cms" }) })
  .then(response => response.json()).then(result => {
    if (!result.ok) { console.error(result.error.message); process.exit(1); }
    process.stdout.write(result.data.token);
  });')"
unset password
```

A session lasts 90 days. It ends sooner when the same person signs out of Source. When tools answer `unauthorized`, run these commands again and restart the client. Treat the token like the password.

The hosted MCP accepts this token as a bearer token too. The stdio client needs Node 24 and uses the production API by default. Set `SOURCE_API_ORIGIN` only for a trusted HTTPS deployment or a loopback development API at `http://127.0.0.1`. Use one transport per connection.

```sh
npm ci --ignore-scripts --prefix tools/source-mcp
node tools/source-mcp/server.mjs
```

Keep session tokens out of chat, arguments, source control and tool inputs. Use a scoped editor for content work. An agency owner can reach every workspace. Before sending invitations, changing access, deleting data, uploading files or publishing, obtain specific user authorization. The `confirm` input records intent. Server permissions apply independently.

## Workflows

Use immutable workspace keys and site slugs. Use `list_collections` to find writable field keys, settings views and queue counts. Pass `collectionId` for one collection. A new website has no custom collections. Follow the [schema example](../../docs/cms/shared-source.md) to define them. The schema tools need an agency owner or administrator. Client workspace administrators are refused.

1. Read an item using `get_item`. For a partial edit send `update_item` with only changed fields and the exact previous `modifiedAt` under `expectedModifiedAt`. A conflict requires re-reading the item and reviewing the new values. Editorial edits preserve the previous live copy. Data collections, including media and redirects, take effect immediately.
2. Import arrays of field maps. With `match`, updates use a unique field and commit one at a time, at most 200 rows in a call. Check results before retrying a failed batch. When inserting, `downloadImages: true` copies image fields given as `https` addresses into the media library. Use it instead of sending image files as base64. `import_items` and `set_item_status` return each record's id, title, status and `modifiedAt`. Export pages use `nextOffset`. Exports leave out computed and read-only fields where the rows can be imported again. Orders and customers keep every field. Prefer individual timestamp-checked edits when other people are editing.
3. Add page metadata only for paths returned by the website manifest. Page tools edit Source metadata. The website repository owns the routes. Upload public assets as raw base64, without a data URL prefix. Direct storage uses a signed R2 PUT. The bridge accepts up to 4 MiB and direct storage up to 100 MiB. Hosted request limits apply to the entire encoded message. Use stdio for larger direct uploads.
4. Set the status to `queued_to_publish`. To take live items off the website, read `review_unpublish` first: it names the items, pages and menus that lead to them. Then set `not_published`, with a `redirect` where visitors should go elsewhere (`301` for good, `302` for now). They stay on the website until the next publish. Setting `draft` calls a queued change off. Read `review_queue`, inspect the values (page through `items` with `nextOffset`) and pass the exact `reviewed` list from the first page (offset 0), which covers the whole queue, to `publish_site` for the same scope. Later pages have no list, so anything changed while you were reading is refused. If the queue is too large to pass back, review and publish one collection at a time with `collectionId`, queue it in smaller batches, or publish from Source. Then read the queue again. Explicitly select a configured staging or production destination. Staging needs the full site queue. Pass the returned revision to `deploy_site` and poll `get_deployment_status` with the baseline and trigger time. A successful trigger alone does not verify the live build.
5. To add a language such as Spanish, send `update_site_settings` with every language the site should have: `"languages": "fr, es"`. Then translate the site settings, pages and items: each has a `translations` field with JSON text such as `{"es":{"title":"Hola"}}`. The update tools replace it as a whole, so send the languages already there too. `import_items` with `match` adds to it instead: only the texts you send change, and an empty text removes that one. Fields that can't be translated are refused by name. Queue and publish as above. The website's own words are files in its repository, under `src/text/es`. [How languages work](../../docs/languages.md)
6. On shared sites an administrator can read published versions, staging builds included, and restore one item or the whole website. For the whole website, read `review_site_restore` first. `restore_site_version` then queues the older content, and `publish_site` puts it live. Editors can put back an earlier edit of one item with `list_item_edits` and `restore_item_edit`. The current schema and references must be compatible. Use the current timestamp for an existing item, or explicit null to recreate a deleted item with a new ID. Review and publish separately. Versions exclude unpublished drafts, binary files and website code.

7. To publish part of the queue, or an item that isn't queued, send it to `publish_items` with the destination's `version` from `get_publishing`. `preview_on_staging` shows the queue and one more saved item on the staging website without changing the queue. Both need `deploy_site` after them.
8. When an item's address changes, save the new slug, call `redirect_old_address`, then publish. Source only knows the addresses of its own collections, such as products. For a collection made for the website, add an item to `redirect-rules` with `sourcePath`, `targetUrl` and `statusCode` instead.
9. Messages and bookings are items of the collection `form-submissions`. `add_booking`, `move_booking` and `cancel_booking` email the person who booked. Read `get_booking_availability` first.
10. `delete_person_details` deletes for good what `find_person_details` counts. Use it only for a privacy request.

## What each person's agent can do

An agent has the rights of the person who connected it. The API checks them on every call, and `get_my_access` lists them. A tool outside them answers `forbidden`, or `not_found` for something the person may not know about.

| Person | Can use |
| --- | --- |
| Agency owner or administrator | Every tool, in every workspace. The only ones who can use the tools for schemas, project setup, member policy, live definitions, the team, new or deleted workspaces, `duplicate_site`, `connect_site`, `retry_site_setup`, `update_site_config`, `retry_activity` and agency settings |
| Workspace administrator | In their workspaces: websites, projects, members, domains, forms, messages, bookings, website accounts, orders, live values, private files, versions and restores, and everything an editor can |
| Editor | Items, pages, site settings, media, earlier edits, publishing and deploying, visitor reports and annotations. Not orders, customers, messages or domains |
| Editor of some websites | The same, on those websites only |
| Form responder | An editor who can also read messages and mark them. Not export, delete or book |
| Agency team editor | Reads the team and agency settings. Otherwise an editor of the workspaces they are in |

`src/services/agency/mcp-access.test.ts` tries every tool as each of them. It also fails when Source gets a route that has no tool and no reason on its list. These have none on purpose:

- handing over the agency
- deciding what happens to an unsettled payment: `list_unsettled_payments` only lists them
- links that open a private file or accept an invitation for anyone who has them
- scheduled publishing, which shared websites don't have
- choosing a branch, because managed websites always build `main`
- a rendered draft page: use `preview_on_staging`
- notifications, and what only keeps Source's own screens up to date

## Website member and live data setup

Only agency owners and administrators can configure these services on eligible shared sites. Use the site's workspace key and slug. Changes take effect immediately. Review the full change with the user before setting `confirm: true`. Send the latest version as `expectedVersion`, or zero for initial setup. If a write conflicts, read again and review the differences before retrying.

- `read_member_policy` returns website member rules and the permissions each private resource requires. Content and owner IDs stay out of tool results. Pass the full `policy` to `set_member_policy`, including empty arrays and maps. Set `includes` to inherit other roles, `assignable` to allow manual assignment, `signup` for default roles, and `products` and `plans` for billing grants. Removing a role retires its ID. Existing resources are preserved. Use the agency API for changes to private content or ownership.
- `list_live_definitions` shows the current settings and versions without values. `set_live_definition` replaces one whole item, so supply the complete approved JSON value. A null `permission` makes the value public. A null `capacity` disables reservations. The `editable` flag allows workspace operators to update supported values and capacity. Keep secrets out of tool inputs.

## Content format and long values

Rich-text fields take a small Markdown subset: `##` and `###` headings, `- ` and `1. ` lists, `> ` quotes, `**bold**`, `*italic*`, `` `code` `` and `[text](https://… or /path)` links. HTML is not interpreted and shows as text. `#` headings, tables and images are not supported. The parser is `src/contracts/cms/rich-text.ts`.

`list_items` returns 10 records by default. In it and in `review_queue`, a value over 500 characters moves from `values` to `shortenedValues` as a marked preview. Read `get_item`, or set `includeValues`, for the stored text. Writes that contain the preview marker are refused. `export_items` is always full.

`delete_item` is refused while other records use the item, and names them. Set `deleteReferenced` only when the user accepts that records naming it by slug, such as articles by an author, will point at nothing. Links made with reference fields are refused even then, so change those first.

## Tool directory

| Area | Tools |
| --- | --- |
| Access and agency | `get_my_access`, `get_agency_settings`, `update_agency_settings` |
| Workspaces | `list_workspaces`, `get_workspace`, `create_workspace`, `update_workspace`, `upload_workspace_logo`, `delete_workspace` |
| Projects | `list_projects`, `create_project`, `rename_project`, `delete_project`, `get_project_sharing` |
| Websites | `list_sites`, `check_site_availability`, `create_site`, `retry_site_setup`, `connect_site`, `update_site`, `move_site`, `duplicate_site`, `delete_site`, `restore_site`, `get_site_usage`, `get_site_features`, `set_site_features` |
| Schemas | `read_site_schema`, `update_site_schema`, `delete_collection`, `delete_field` |
| Website and project setup, agency admins only | `get_site_config`, `update_site_config`, `get_project_setup`, `update_project_setup` |
| Website member policy | `read_member_policy`, `set_member_policy` |
| Website members | `list_website_members`, `set_website_member` |
| Live data | `list_live_definitions`, `set_live_definition`, `list_live_values`, `update_live_value` |
| Items | `list_collections`, `list_items`, `get_item`, `create_item`, `update_item`, `delete_item`, `import_items`, `export_items`, `review_unpublish`, `set_item_status`, `list_item_edits`, `restore_item_edit`, `redirect_old_address` |
| Pages and SEO | `list_pages`, `create_page`, `update_page`, `delete_page`, `get_site_settings`, `create_site_settings`, `update_site_settings` |
| Media | `list_assets`, `upload_asset`, `update_asset`, `replace_asset`, `delete_asset`, `move_assets`, `get_asset_uses` |
| Private files | `list_private_files`, `upload_private_file`, `delete_private_file` |
| Forms and bookings | `get_form_settings`, `update_form_settings`, `mark_submission`, `get_booking_availability`, `add_booking`, `move_booking`, `cancel_booking` |
| Publication history | `list_versions`, `get_version`, `restore_item_version`, `review_site_restore`, `restore_site_version` |
| Publishing | `get_publishing`, `review_queue`, `publish_site`, `publish_items`, `preview_on_staging`, `prepare_deployment`, `deploy_site`, `get_deployment_status` |
| Analytics | `read_report`, `get_analytics_property`, `list_annotations`, `add_annotation`, `update_annotation`, `delete_annotation` |
| Domains | `add_domain`, `verify_domain`, `set_primary_domain`, `reconcile_domain`, `remove_domain` |
| Workspace access | `list_members`, `invite_editor`, `invite_workspace_member`, `restrict_editor`, `grant_workspace_access`, `set_member_role`, `remove_member` |
| Agency team | `list_team`, `invite_teammate`, `update_teammate`, `remove_teammate`, `resend_invitation`, `revoke_invitation` |
| Auth-enabled website accounts | `list_site_users`, `get_site_user`, `manage_site_user`, `delete_site_user`, `import_site_users`, `invite_site_users` |
| Privacy requests | `find_person_details`, `delete_person_details` |
| Automation and payments | `list_activity`, `retry_activity`, `list_unsettled_payments` |

Use `invite_editor` for restricted access. `invite_workspace_member` grants the entire workspace. Invitation tools omit secret acceptance links. If delivery returns `link`, copy it in Source. Shared editorial sites support Source members. Customer account tools require a dedicated auth-enabled site.

## How the connection works

The API follows the [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). A refused call names `/.well-known/oauth-protected-resource/api/mcp`, which leads the agent to the rest:

| Address | For |
| --- | --- |
| `/.well-known/oauth-authorization-server` | Where everything below is |
| `POST /api/auth/mcp/register` | The agent introduces itself. This gives no access |
| `<CMS_ORIGIN>/connect` | The person approves in Source |
| `POST /api/auth/mcp/token` | Trades the approval, then each renewal, for an hour of access |

- An access token only opens `/api/mcp`. Each call checks the person again, so removing them or ending their logins takes effect at once.
- A code or renewal works once. An old one that comes back ends the connection, because somebody has a copy.
- `source_private.mcp_connections` counts each connection's steps. It holds no token and doesn't say whose connection it is.
- Hosted, the API needs `SOURCE_API_ORIGIN` and `CMS_ORIGIN`. They must be the addresses people use.
- Approvals go to this computer, an `https` website or an editor listed in `APP_LINKS` in `src/services/auth/mcp-connections.ts`. Source names the website before anyone allows it.

## Verification

Run `npm --prefix tools/source-mcp test` for the tool contracts. Install root dependencies and put PostgreSQL utilities on PATH before running `bash integration/shared-source.sh`. It starts a disposable local database and drives both MCP transports through the real API. Storage and external hosting are simulated.

## Creating a managed website

An agency administrator checks the desired site slug with `check_site_availability`. Keep the display name unchanged if the slug needs a suffix. Tell the user the repository owner and visibility before creating it. With authorization, call `create_site` with the workspace, site slug, name, optional projectKey, exact visibility and confirm set to true. This copies the organization's template into a new repository and connects two Vercel projects. Never pass provider keys.

Check the returned site's hosting state. If interrupted, refresh `list_sites` before attempting a write. Use `retry_site_setup` on a failed setup. Ready means the links and initial builds were submitted. Check build status separately. The repository field identifies the working copy to clone. Keep credentials out of the website. Configure the empty schema, add media and content, push code to main, then review the queue. Stage and deploy the same revision. Poll the returned deployment ID with the revision until verified. Staging is a shareable URL. Publishing to production needs a verified primary domain and separate authorization.

## Connecting an existing website

A website that Source didn't create has no hosting there, so Source refuses to publish it. An agency administrator connects it in this order:

1. If Source doesn't have the website yet, call `create_site` with `existing` and its live `siteUrl`. This creates nothing at GitHub or Vercel. The slug also names the storage for its uploads, so choose one that no R2 bucket has. It can differ from the repository's name.
2. Define its collections with `update_site_schema`. In both Vercel projects set `CONTENT_SOURCE=api`, `API_ORIGIN`, `PUBLIC_WORKSPACE`, `PUBLIC_SITE`, `PUBLIC_MEDIA_ORIGIN` and the website's own `VITE_SITE_URL`, then deploy production. The website's code must read its content from Source and write `/three-acts-publication.json`, as the Three Acts template does.
3. Call `connect_site`. Upload files only after this, because uploads from before it are stored elsewhere.

`connect_site` needs:

- a repository in the agency's GitHub organization, with `main` as its default branch
- a production and a staging project in the agency's Vercel team, both building that repository from `main`, each with one `vercel.app` address and no custom domain on staging
- a live website that already serves this site's content from the API, which its `/three-acts-publication.json` shows

`connect_site` replaces `STAGING_CONTENT_SECRET` in the staging project and `PAYMENT_SITE_SECRET` in the production project. Other variables stay. It creates the storage for uploads if there is none, changes no content and starts no build. Set `CONTENT_SOURCE=staging` in the staging project afterwards. Publish to staging first, because that project only gets its new key with its next build. New uploads go to `<site>-assets`, so check that `PUBLIC_MEDIA_ORIGIN` in both projects names that address. There is no tool to disconnect a website.
