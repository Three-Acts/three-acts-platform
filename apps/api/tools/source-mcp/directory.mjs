import { z } from "zod";
import { cms, confirm, id, site, slug } from "./client.mjs";

const workspace = { workspace: slug };
const name = z.string().trim().min(1).max(80);
const role = z.enum(["admin", "editor"]);
const email = z.email();
const access = { projects: z.array(slug), sites: z.array(slug) };
const member = { ...workspace, personId: id };
const team = { role, workspaceKeys: z.array(slug), ...confirm };
const version = { expectedVersion: z.int().nonnegative() };
const collectionId = z.string().max(39).regex(/^custom-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
// The API checks each section and says what is wrong with it.
const section = z.record(z.string(), z.unknown()).nullable().optional();
const fieldKey = z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/);
const collections = z.array(z.strictObject({
  id: collectionId, label: name, fields: z.array(z.strictObject({
    key: fieldKey, label: name, type: z.enum(["text","textarea","datetime","number","boolean","reference","image","file","video","link","select"]),
    required: z.boolean().optional(), localized: z.boolean().optional(), helpText: z.string().max(160).optional(), format: z.literal("rich-text").optional(),
    collectionId: collectionId.optional(), cardinality: z.enum(["single","multiple"]).optional(),
    options: z.array(z.strictObject({ value: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), label: name })).min(1).max(24).optional()
  }))
}));

const ws = a => "/workspaces/" + a.workspace;
const website = a => ws(a) + "/sites/" + a.site;
const project = a => ws(a) + "/projects/" + a.projectKey;
const person = a => ws(a) + "/members/" + a.personId;

// A manual invitation link is a bearer credential. Leave it inside Source.
async function delivery(promise) {
  const { invitationId, delivery } = await promise;
  return { invitationId, delivery };
}

export function directory({ request, read, create, change }) {
  const agency = (path, method, body) => request(null, cms + "/agency" + path, method, body);
  read("get_my_access", "Read who you act as and what they may do: their role in the agency, and in each workspace their role, capabilities and the websites they can open. Read it first when a tool answers forbidden.", {}, async () => {
    const [{ person, role, capabilities }, workspaces] = await Promise.all([agency("/me"), agency("/workspaces")]);
    return { person, agencyRole: role ?? null, agencyCapabilities: capabilities, workspaces: workspaces.map(({ key, name, role, capabilities, sites }) =>
      ({ key, name, role, capabilities, sites: sites.map(({ slug }) => slug) })) };
  });
  read("get_agency_settings", "Read the agency's name, reply address, team email domains, and whether clients can invite people.", {}, () => agency("/settings"));
  change("update_agency_settings", "Change agency settings. A setting left out keeps its value. Agency administrators only.",
    { name: name.optional(), replyTo: z.union([email, z.literal("")]).optional(), teamDomains: z.array(z.string().max(253)).optional().describe("Only these addresses can join the team. Replaces the list."),
      clientsCanInvite: z.boolean().optional(), publicRepositories: z.boolean().optional(), ...confirm },
    ({ name, replyTo, teamDomains, clientsCanInvite, publicRepositories }) =>
      agency("/settings", "PATCH", { name, replyTo, teamDomains, clientsCanInvite, publicRepositories }));
  read("list_workspaces", "List accessible workspaces with projects and websites.", {}, () => agency("/workspaces"));
  read("get_workspace", "Read workspace details and your capabilities.", workspace, a => agency(ws(a)));
  create("create_workspace", "Create a workspace. Use its returned key in subsequent calls.", { slug, name },
    a => agency("/workspaces", "POST", a));
  change("update_workspace", "Edit workspace name, address or logo. The workspace key stays fixed.",
    { ...workspace, name: name.optional(), slug: slug.optional(), logoUrl: z.url({ protocol: /^https$/ }).nullable().optional() },
    ({ workspace, ...body }) => agency(ws({ workspace }), "PATCH", body));
  change("upload_workspace_logo", "Upload a square PNG or an SVG under 1 MB as the workspace's logo.",
    { ...workspace, contentType: z.enum(["image/png", "image/svg+xml"]), data: z.base64().min(4).max(1400000).describe("Raw base64, without a data URL prefix."), ...confirm },
    a => agency(ws(a) + "/logo", "POST", { contentType: a.contentType, data: a.data }));
  change("delete_workspace", "Retire the workspace and ALL its websites.", { ...workspace, ...confirm },
    a => agency(ws(a), "DELETE"));

  read("list_projects", "List visible projects in this workspace.", workspace, async a => (await agency(ws(a))).projects);
  create("create_project", "Create a project in a workspace.", { ...workspace, slug, name },
    a => agency(ws(a) + "/projects", "POST", { name: a.name, slug: a.slug }));
  change("rename_project", "Rename a project without changing its key.", { ...workspace, projectKey: slug, name },
    a => agency(project(a), "PATCH", { name: a.name }));
  change("delete_project", "Remove a project. Its websites stay, outside any project.", { ...workspace, projectKey: slug, ...confirm },
    a => agency(project(a), "DELETE"));
  read("get_project_sharing", "Inspect content sharing for this project.", { ...workspace, projectKey: slug },
    a => agency(project(a) + "/sharing"));
  read("get_project_setup", "Read which website a project shares its content or its shop from. Agency administrators only.", { ...workspace, projectKey: slug },
    a => agency(project(a) + "/setup"));
  change("update_project_setup", "Choose what a project's websites use from one of them. content shares published collections, and journalReaders publish the source's articles as their own. shop shares shopper accounts and orders, and every change signs those shoppers out. Null stops sharing. A part left out keeps its value. Agency administrators only.",
    { ...workspace, projectKey: slug,
      content: z.strictObject({ sourceSite: slug, collections: z.array(slug).min(1), journalReaders: z.array(slug).optional() }).nullable().optional(),
      shop: z.strictObject({ sourceSite: slug, memberSites: z.array(slug).min(1) }).nullable().optional(), ...confirm },
    a => agency(project(a) + "/setup", "PATCH", { content: a.content, shop: a.shop }));
  read("list_sites", "List accessible websites in a workspace.", workspace, async a => (await agency(ws(a))).sites);
  read("check_site_availability", "Check Source, GitHub, both Vercel projects and subdomains. Returns an alternative and repository visibility. Does not reserve names.",
    { ...site, projectKey: slug.optional() },
    a => agency(ws(a) + "/sites/availability", "POST", { slug: a.site, projectKey: a.projectKey }));
  create("create_site", "Create an empty website. For managed hosting check availability first, then pass visibility and confirm to generate the GitHub repository and two linked Vercel projects. Inspect hosting.state before continuing. Omit siteUrl on managed hosting. For a website that already has its own repository and hosting, pass existing and its live siteUrl instead: nothing is created at GitHub or Vercel, and connect_site links it later.",
    { ...site, name, projectKey: slug.optional(), siteUrl: z.url({ protocol: /^https$/ }).optional(),
      timeZone: z.string().max(64).optional().describe("Where the business is, such as Africa/Johannesburg. The dates in its content and its bookings use this clock. UTC without one."),
      existing: z.literal(true).optional(), visibility: z.enum(["public", "private"]).optional(), confirm: confirm.confirm.optional() },
    ({ workspace, site, ...body }) => agency(ws({ workspace }) + "/sites", "POST", { slug: site, ...body }));
  change("retry_site_setup", "Resume a failed website setup using only previously recorded resources and the original repository visibility.",
    { ...site, ...confirm }, a => agency(website(a) + "/provision", "POST", { confirm: true }));
  change("connect_site", "Connect a website that Source didn’t create to the GitHub repository and the two Vercel projects it already has, so that it can be staged and published from Source. Its live address must already serve this site. Names default to the site slug, and the slug with -staging. Replaces the staging and payment keys in those projects. Content doesn’t change and nothing is built.",
    { ...site, repository: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/).optional(), production: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/).optional(), staging: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/).optional(), ...confirm },
    ({ workspace, site, ...body }) => agency(website({ workspace, site }) + "/connect", "POST", body));
  change("update_site", "Rename a website in Source or change its public address. Its slug stays. On managed hosting the address follows the primary domain: use set_primary_domain.",
    { ...site, name: name.optional(), siteUrl: z.url({ protocol: /^https$/ }).nullable().optional() },
    ({ workspace, site, ...body }) => agency(website({ workspace, site }), "PATCH", body));
  change("move_site", "Move a website to another project in the same workspace, or out of its project with null. Its content and hosting stay.",
    { ...site, projectKey: slug.nullable(), ...confirm }, a => agency(website(a) + "/project", "PATCH", { projectKey: a.projectKey }));
  create("duplicate_site", "Create a website with the same collections, forms and settings as this one, without its content, media, addresses or keys. On managed hosting this creates a repository and two Vercel projects, so check availability first and pass the visibility it returns. Agency administrators only.",
    { ...site, newSite: slug, name, visibility: z.enum(["public", "private"]).optional(), ...confirm },
    a => agency(website(a) + "/duplicate", "POST", { slug: a.newSite, name: a.name, visibility: a.visibility, confirm: true }));
  read("get_site_usage", "Count a website's items, their size in bytes and its form messages.", site, a => agency(website(a) + "/usage"));
  change("restore_site", "Bring an archived website back into Source. get_workspace lists them under archivedSites.", site, a => agency(website(a) + "/restore", "POST"));
  change("delete_site", "Archive a website: it leaves Source, and restore_site brings it back with everything it had. The public website stays online.", { ...site, ...confirm }, a => agency(website(a), "DELETE"));
  read("get_site_features", "Read site capabilities and inherited settings.", site, a => agency(website(a) + "/features"));
  change("set_site_features", "Replace features. Shared CMS supports forms and analytics. Null restores inheritance. A feature that still holds forms, products, customers or an analytics provider can't be switched off.",
    { ...site, features: z.array(slug).nullable(), ...confirm }, a => agency(website(a) + "/features", "PATCH", { features: a.features }));

  read("get_site_config", "Read a website's own settings and their version: shop prices, email sender, Google Analytics property, order emails, and setup, which holds automations, form responders, addresses and switches. Agency administrators see all of it.",
    site, a => agency(website(a) + "/config"));
  change("update_site_config", "Save sections of a website's settings, with the version from get_site_config. A section left out keeps its value, and null clears it. A section replaces the stored one as a whole, so send all of it. In setup: automations, responders (email addresses of editors who answer forms), canonicalOrigin, previewOrigin, briefs, savedCart, privateFiles. A webhook has no secret: the API works it out.",
    { ...site, ...version, shop: section, email: section, analytics: section, orderEmails: section, setup: section, ...confirm },
    a => agency(website(a) + "/config", "PATCH",
      { expectedVersion: a.expectedVersion, shop: a.shop, email: a.email, analytics: a.analytics, orderEmails: a.orderEmails, setup: a.setup }));

  read("read_site_schema", "Read the schema version and custom collection definitions. Agency administrators only.", site, a => agency(website(a) + "/schema"));
  change("update_site_schema", "Send the full custom collection list after read_site_schema. Title and slug are automatic. Agency administrators only. Add collections, fields or select options, edit labels and helpText, or change required. A field can only become required, or be added as required, when no saved item has it empty. Plain textarea becomes text only without saved paragraphs, and text can always become textarea. No other type changes. A select field needs options with permanent values. Existing options cannot be removed. References must stay in this schema.",
    { ...site, ...version, collections, ...confirm },
    a => agency(website(a) + "/schema", "PATCH", { expectedVersion: a.expectedVersion, collections: a.collections }));
  const removal = { ...site, ...version, collectionId, ...confirm };
  const remove = kind => ({ workspace, site, ...body }) =>
    agency(website({ workspace, site }) + "/schema/remove", "POST", { ...body, kind });
  change("delete_collection", "Remove one empty, unreferenced custom collection.", removal, remove("collection"));
  change("delete_field", "Remove a custom field after all draft and live values are cleared.",
    { ...removal, fieldKey }, remove("field"));

  read("list_members", "List workspace members and invitations.", workspace, a => agency(ws(a) + "/members"));
  create("invite_editor", "Invite an editor only to the listed sites and projects. May send email.",
    { ...workspace, email, ...access, ...confirm }, a => delivery(agency(ws(a) + "/invitations/scoped", "POST",
      { email: a.email, role: "editor", access: { projects: a.projects, sites: a.sites } })));
  create("invite_workspace_member", "Invite a member to the entire workspace. Use invite_editor for limited access. May send email.",
    { ...workspace, email, role, ...confirm }, a => delivery(agency(ws(a) + "/invitations", "POST", { email: a.email, role: a.role })));
  change("restrict_editor", "Replace a workspace editor’s allowed projects and websites. Two empty lists revoke all site access.",
    { ...member, ...access, ...confirm }, a => agency(person(a) + "/access", "PATCH", { access: { projects: a.projects, sites: a.sites } }));
  change("grant_workspace_access", "Grant an editor access to every current and future site in this workspace.",
    { ...member, ...confirm }, a => agency(person(a) + "/access", "PATCH", { access: null }));
  change("set_member_role", "Change workspace role. Admin grants access across the workspace.",
    { ...member, role, ...confirm }, a => agency(person(a), "PATCH", { role: a.role }));
  change("remove_member", "Remove a workspace member.", { ...member, ...confirm }, a => agency(person(a), "DELETE"));
  read("list_team", "List agency teammates and pending invitations.", {}, () => agency("/team"));
  create("invite_teammate", "Invite an agency teammate. Admin grants agency-wide access. May send email.",
    { email, ...team }, a => delivery(agency("/team/invitations", "POST", { email: a.email, role: a.role, workspaceKeys: a.role === "editor" ? a.workspaceKeys : undefined })));
  change("update_teammate", "Replace agency role and workspace assignments.",
    { personId: id, ...team }, a => agency("/team/people/" + a.personId, "PATCH", { role: a.role, workspaceKeys: a.role === "editor" ? a.workspaceKeys : undefined }));
  change("remove_teammate", "Remove an agency teammate.", { personId: id, ...confirm }, a => agency("/team/people/" + a.personId, "DELETE"));
  change("resend_invitation", "Resend a pending invitation. May send email.", { invitationId: id, ...confirm },
    a => delivery(agency("/invitations/" + a.invitationId + "/resend", "POST", {})));
  change("revoke_invitation", "Revoke a pending invitation.", { invitationId: id, ...confirm },
    async a => ({ revoked: (await agency("/invitations/" + a.invitationId, "DELETE")).revoked }));
}
