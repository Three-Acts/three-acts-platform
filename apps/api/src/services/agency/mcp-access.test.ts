import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { registerCatalog } from "../../../tools/source-mcp/catalog.mjs";
import { signSessionToken } from "../../domains/auth/server/index.js";
import { SAMPLE_PEOPLE as P, sampleAgency } from "../../domains/agency/sample.js";
import { invokeManagement } from "../../http/dispatch.js";
import { setAgencyStoreForTests } from "./service.js";
import { MemoryAgencyStore } from "./store.js";

const SECRET = "fixture-auth-secret";
const ENV = { AGENCY_STORE: "memory", AGENCY_SUPABASE_URL: "https://db.example.test", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture-database-key",
  CMS_DATA_BACKEND: "file", AUTH_SECRET: SECRET, CMS_AUTH_MODE: "env", CMS_ORIGIN: "https://cms.studio.example", NODE_ENV: "test" };
type Tool = { config: { inputSchema: { parse(input: unknown): unknown; shape: Record<string, unknown> } }; run(input: unknown): Promise<{ isError: boolean; content: [{ text: string }] }> };

function toolsOf(person: { id: string; email: string; name: string }, transport = invokeManagement) {
  const { token } = signSessionToken({ sub: person.id, email: person.email, name: person.name, scope: "cms", ttlSeconds: 3600 }, SECRET);
  const tools = new Map<string, Tool>();
  registerCatalog({ registerTool: (name: string, config: Tool["config"], run: Tool["run"]) => tools.set(name, { config, run }) } as never,
    { token, origin: "https://source.internal", transport, clean: (bytes: Buffer) => bytes } as never);
  return tools;
}

const uuid = "983a835a-e959-45ab-8d8b-26ea7b477bbb";
const email = "reader@example.org";
const days = { from: "2026-03-01", to: "2026-03-07" };
const item = { collectionId: "articles", recordId: "entry" };
const edit = { expectedModifiedAt: "now", values: { title: "A" } };
const reviewed = [{ collectionId: "articles", id: "entry", modifiedAt: "now" }];
const file = { data: "YQ==", fileName: "a.csv", contentType: "text/csv" };
const booking = { form: "custom-table", name: "A", booking: { start: "2027-02-01T18:00" } };
const INPUT: Record<string, object> = {
  create_workspace: { slug: "new-place", name: "New" }, update_workspace: { name: "New" }, update_agency_settings: { name: "New" },
  upload_workspace_logo: { contentType: "image/png", data: "YQ==" },
  create_project: { slug: "books", name: "Books" }, rename_project: { name: "Books" }, update_project_setup: { content: null },
  create_site: { site: "blog", name: "Blog" }, update_site: { name: "Blog" }, move_site: { projectKey: null }, duplicate_site: { newSite: "blog", name: "Blog" },
  connect_site: { repository: "Blog" }, set_site_features: { features: [] },
  update_site_config: { expectedVersion: 0, setup: { savedCart: true } }, update_site_schema: { expectedVersion: 0, collections: [] },
  delete_collection: { expectedVersion: 0, collectionId: "custom-books" }, delete_field: { expectedVersion: 0, collectionId: "custom-books", fieldKey: "title" },
  set_member_policy: { expectedVersion: 0, policy: { permissions: [], roles: [], signup: [], products: {}, plans: {} } },
  set_live_definition: { expectedVersion: 0, key: "slots", label: "Slots", capacity: null, permission: null, editable: true, value: 1 },
  update_live_value: { expectedVersion: 1, key: "slots", value: 1 }, retry_activity: { id: uuid },
  invite_editor: { email, sites: ["main"], projects: [] }, invite_workspace_member: { email, role: "editor" },
  restrict_editor: { personId: P.lena.id, sites: ["main"], projects: [] }, grant_workspace_access: { personId: P.lena.id },
  set_member_role: { personId: P.lena.id, role: "admin" }, remove_member: { personId: P.lena.id },
  invite_teammate: { email: "new@studio.example", role: "editor", workspaceKeys: [] }, update_teammate: { personId: P.tom.id, role: "editor", workspaceKeys: [] },
  remove_teammate: { personId: P.tom.id }, resend_invitation: { invitationId: "inv-marco" }, revoke_invitation: { invitationId: "inv-marco" },
  get_form_settings: {}, update_form_settings: { expectedVersion: 0, recipients: { default: [], forms: {} } },
  mark_submission: { recordId: "entry", as: "spam" }, get_booking_availability: { form: "custom-table" }, add_booking: booking,
  move_booking: { recordId: "entry", booking: booking.booking }, cancel_booking: { recordId: "entry" },
  set_website_member: { personId: uuid, roles: [], suspended: false, expectedVersion: 0, policyVersion: 1 },
  find_person_details: { email }, delete_person_details: { email, revision: "r1" },
  list_items: item, get_item: item, create_item: { ...item, values: edit.values }, update_item: { ...item, ...edit }, delete_item: { ...item, expectedModifiedAt: "now" },
  import_items: { ...item, rows: [{ title: "A" }] }, export_items: item, set_item_status: { ...item, recordIds: ["entry"], publishStatus: "draft" }, review_unpublish: { ...item, recordIds: ["entry"] },
  create_page: { values: edit.values }, update_page: { recordId: "entry", ...edit }, delete_page: { recordId: "entry", expectedModifiedAt: "now" },
  create_site_settings: { values: edit.values }, update_site_settings: { recordId: "entry", ...edit },
  upload_asset: { ...file, assetName: "A" }, update_asset: { recordId: "entry", ...edit }, replace_asset: { ...file, recordId: "entry", expectedModifiedAt: "now" }, delete_asset: { recordId: "entry", expectedModifiedAt: "now" },
  move_assets: { recordIds: ["entry"], folder: "" }, get_asset_uses: { recordIds: ["entry"] }, upload_private_file: file, delete_private_file: { fileId: "1798761600000-" + uuid + ".YS5jc3Y" },
  list_item_edits: item, restore_item_edit: { ...item, versionId: uuid, expectedModifiedAt: "now" }, redirect_old_address: { ...item, liveSlug: "old", slug: "new" },
  get_version: { ...item, revision: uuid }, restore_item_version: { ...item, revision: uuid, expectedModifiedAt: "now" },
  review_site_restore: { revision: uuid, expectedRevision: null }, restore_site_version: { revision: uuid, expectedRevision: null },
  review_queue: {}, publish_site: { target: "production", reviewed }, publish_items: { target: "production", version: "a".repeat(64), reviewed }, preview_on_staging: { version: "a".repeat(64) },
  prepare_deployment: { target: "production" }, deploy_site: { target: "production", revision: uuid }, get_deployment_status: { target: "production", revision: uuid, id: "dpl_Ab12" },
  add_domain: { name: "books.example" }, verify_domain: { name: "books.example" }, set_primary_domain: { name: "books.example" }, reconcile_domain: { name: "books.example" }, remove_domain: { name: "books.example" },
  list_annotations: days, add_annotation: { title: "A", ...days }, update_annotation: { annotationId: "4", title: "A", ...days }, delete_annotation: { annotationId: "4" }, read_report: { report: "overview", ...days },
  get_site_user: { personId: uuid }, delete_site_user: { personId: uuid }, manage_site_user: { personId: uuid, action: "invite" }, import_site_users: { people: [{ email, name: "A" }] }, invite_site_users: { ids: [uuid] }
};

type Name = keyof typeof PEOPLE;
/** Daniel opens only the journal. Everyone is tried on the main website of Cedar House, which Sofia isn't in. */
const PEOPLE = { owner: P.cameron, agencyAdmin: P.ama, team: P.sofia, admin: P.hannah, editor: P.lena, limited: P.daniel };

const agency: Name[] = ["owner", "agencyAdmin"];
const admins: Name[] = [...agency, "admin"];
const editors: Name[] = [...admins, "editor"];
/** Who each tool works for. Everyone else is refused, whatever the agent sends. */
const GROUPS: [Name[], string][] = [
  [Object.keys(PEOPLE) as Name[], "get_my_access list_workspaces get_booking_availability"],
  [[...agency, "team"], "get_agency_settings list_team"],
  [[...editors, "limited"], "get_workspace list_projects list_sites list_members"],
  [agency, "update_agency_settings create_workspace delete_workspace get_project_setup update_project_setup check_site_availability retry_site_setup connect_site " +
    "duplicate_site update_site_config read_site_schema update_site_schema delete_collection delete_field read_member_policy set_member_policy list_live_definitions " +
    "set_live_definition retry_activity invite_teammate update_teammate remove_teammate"],
  [admins, "update_workspace upload_workspace_logo create_project rename_project delete_project get_project_sharing create_site update_site move_site restore_site delete_site " +
    "get_site_usage set_site_features get_site_config invite_editor invite_workspace_member restrict_editor grant_workspace_access set_member_role remove_member " +
    "resend_invitation revoke_invitation list_versions get_version review_site_restore restore_site_version restore_item_version " +
    "list_private_files upload_private_file delete_private_file get_form_settings update_form_settings mark_submission add_booking move_booking cancel_booking " +
    "add_domain remove_domain verify_domain set_primary_domain reconcile_domain list_site_users get_site_user manage_site_user delete_site_user import_site_users invite_site_users " +
    "list_website_members set_website_member find_person_details delete_person_details list_live_values update_live_value list_activity list_unsettled_payments"],
  [editors, "get_site_features list_collections list_items get_item create_item update_item delete_item export_items import_items review_unpublish set_item_status " +
    "list_pages create_page update_page delete_page get_site_settings create_site_settings update_site_settings list_assets upload_asset update_asset replace_asset delete_asset move_assets get_asset_uses " +
    "list_item_edits restore_item_edit redirect_old_address get_publishing review_queue publish_site publish_items preview_on_staging prepare_deployment deploy_site get_deployment_status " +
    "read_report get_analytics_property list_annotations add_annotation update_annotation delete_annotation"]
];
const expected = new Map(GROUPS.flatMap(([names, tools]) => tools.split(" ").map(tool => [tool, names] as const)));

/** The real API behind the tools, without a network: a permitted call may still fail for a missing database. */
async function useApi(t: TestContext) {
  const previous = { ...process.env };
  const dataDir = await mkdtemp(join(tmpdir(), "three-acts-mcp-"));
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    setAgencyStoreForTests(undefined);
    await rm(dataDir, { recursive: true, force: true });
  });
  for (const key of ["VERCEL", "VERCEL_ENV", "CMS_WORKSPACES", "PUBLISH_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[key];
  Object.assign(process.env, ENV, { CMS_DATA_DIR: dataDir });
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: "offline", message: "offline" }, { status: 400 }));
  for (const level of ["error", "info", "warn"] as const) t.mock.method(console, level, () => undefined);
}

/** Calls a tool on a fresh agency and returns the error, or null when it worked. */
async function call(tools: Map<string, Tool>, name: string, extra: object = {}): Promise<{ status?: number; code: string } | null> {
  const doc = sampleAgency();
  const cedar = doc.workspaces.find(({ key }) => key === "cedar-house")!;
  cedar.members.find(({ personId }) => personId === P.daniel.id)!.access = { projects: [], sites: ["journal"] };
  cedar.projects = [{ key: "books", name: "Books", createdAt: cedar.createdAt }];
  for (const site of cedar.sites) Object.assign(site, { shop: true, features: ["auth", "commerce", "forms", "order-history", "analytics"] });
  setAgencyStoreForTests(new MemoryAgencyStore(doc));
  const { config, run } = tools.get(name)!;
  const all = { workspace: "cedar-house", site: "main", projectKey: "books", confirm: true, ...INPUT[name], ...extra };
  const input = Object.fromEntries(Object.entries(all).filter(([key]) => key in config.inputSchema.shape));
  const result = await run(config.inputSchema.parse(input));
  return result.isError ? JSON.parse(result.content[0].text) as { status?: number; code: string } : null;
}

test("every tool works for the roles it is meant for, and for nobody else", async t => {
  await useApi(t);
  const people = (Object.keys(PEOPLE) as Name[]).map(name => [name, toolsOf(PEOPLE[name])] as const);
  assert.deepEqual([...expected.keys()].sort(), [...people[0][1].keys()].sort(), "Say here who a new tool is for.");
  for (const [tool, names] of expected) {
    const owner = await call(people[0][1], tool);
    assert.ok(!owner || ![401, 403].includes(owner.status!) && owner.code !== "feature_disabled" && owner.status !== undefined, tool + " " + JSON.stringify(owner));
    const allowed: Name[] = [];
    for (const [name, tools] of people) {
      const error = await call(tools, tool);
      // Something a person may not know about looks as if it weren't there.
      const refused = error?.status === 403 || (error?.status === 404 && JSON.stringify(error) !== JSON.stringify(owner));
      if (!refused) allowed.push(name);
    }
    assert.deepEqual(allowed.sort(), [...names].sort(), tool);
  }
});

test("an editor of one website works there, and a form responder only reads and marks messages", async t => {
  await useApi(t);
  const limited = toolsOf(P.daniel);
  for (const tool of GROUPS.find(([names]) => names === editors)![1].split(" ")) {
    assert.notEqual((await call(limited, tool, { site: "journal" }))?.status, 403, tool);
  }
  const editor = toolsOf(P.lena);
  const inbox = { collectionId: "form-submissions" };
  for (const collectionId of ["form-submissions", "orders", "customers", "discount-codes"]) {
    assert.equal((await call(editor, "list_items", { collectionId }))?.status, 403, collectionId);
  }
  process.env.WORKSPACE_CEDAR_HOUSE_FORM_RESPONDERS = P.lena.email;
  for (const tool of ["list_items", "get_item", "mark_submission"]) assert.notEqual((await call(editor, tool, inbox))?.status, 403, tool);
  for (const tool of ["delete_item", "add_booking", "cancel_booking", "get_form_settings"]) assert.equal((await call(editor, tool, inbox))?.status, 403, tool);
});

/** What Source can do that agents are deliberately not given. */
const NOT_OFFERED: Record<string, string> = {
  "POST /api/cms/agency/settings/transfer": "The owner hands over the agency in person.",
  "GET /api/cms/agency/invitations/:invitationId/link": "The link lets anyone in who has it.",
  "GET /api/cms/media/private/[fileId]": "The link opens the file for anyone who has it.",
  "POST /api/finance/resolve": "A person checks the payment provider first.",
  "POST /api/finance/recovery": "Runs by itself every day.",
  "GET /api/cms/schedules": "Shared websites have no scheduled publishing.",
  "POST /api/cms/schedules": "Shared websites have no scheduled publishing.",
  "GET /api/cms/publishing/[...path]": "Only lists branches, and managed websites always build main.",
  "POST /api/cms/live": "Reservations are made by visitors.",
  "POST /api/cms/preview": "A whole rendered page is too long for an agent. preview_on_staging shows the same.",
  "GET /api/cms/form-builder": "Only on a local computer.",
  "POST /api/cms/form-builder": "Only on a local computer.",
  "GET /api/cms/local-release": "Only on a local computer.",
  "POST /api/cms/local-release": "Only on a local computer.",
  "GET /api/cms/agency/notifications": "A person's own list in Source.",
  "POST /api/cms/agency/notifications/read": "A person's own list in Source.",
  "GET /api/cms/workspaces": "list_workspaces says the same.",
  "GET /api/cms/changes": "Keeps open screens of Source up to date.",
  "GET /api/cms/site-services": "Tells Source's screens what to show."
};

test("everything Source can do has a tool, or a reason why not", async () => {
  const routes: [string, RegExp][] = [];
  const add = (method: string, path: string) => routes.push([method + " " + path,
    new RegExp("^" + method + " " + path.replace(/\[\.\.\.\w+\]/g, ".+").replace(/\[\w+\]|:\w+/g, "[^/]+") + "$")]);
  const source = (path: string) => readFile(new URL("../../" + path, import.meta.url), "utf8");
  const table = (await source("http/dispatch.ts")).matchAll(/"(\/api\/(?:cms\/|deploy|finance\/re(?:covery|solve)|forms\/availability)[^"]*)": \(\) =>\s*import\("\.\.\/([^"]+)\.js"\)/g);
  for (const [, path, file] of table) {
    if (path.startsWith("/api/cms/agency/")) continue;
    const methods = /withApi\(\s*(\[[^\]]*\])/.exec(await source(file + ".ts"));
    assert.ok(methods, file);
    for (const method of JSON.parse(methods[1]) as string[]) add(method, path);
  }
  for (const [, method, path] of (await source("services/agency/routes.ts")).matchAll(/^route\("(\w+)", "([^"]+)"/gm)) add(method, "/api/cms/agency/" + path);
  assert.ok(routes.length > 90, String(routes.length));

  const used = new Set<string>();
  const answer = { sites: [], projects: [], items: [], rows: [], records: [], total: 0, version: 0, policy: null };
  const tools = toolsOf(P.cameron, async (url, init) => {
    used.add(init.method + " " + url.pathname);
    return Response.json({ ok: true, data: url.pathname === "/api/cms/collections" ? [{ id: "articles", titleField: "title", fields: [] }] : answer });
  });
  for (const tool of tools.keys()) await call(tools, tool);
  const missing = routes.filter(([, pattern]) => ![...used].some(path => pattern.test(path))).map(([name]) => name);
  assert.deepEqual(missing.sort(), Object.keys(NOT_OFFERED).sort(), "Add a tool, or say here why agents don't get one.");
});
