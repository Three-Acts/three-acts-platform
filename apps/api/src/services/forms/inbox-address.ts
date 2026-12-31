import { canOpenSite, findPersonByEmail, workspaceRole } from "../../domains/agency/index.js";
import { cmsOrigin, loadAgency } from "../agency/service.js";
import { getCmsAuthMode, getCmsEditors } from "../auth/config.js";
import { mayViewCollection } from "../auth/operations.js";
import { agencyEnabled, currentSite, currentWorkspace, workspacesEnabled } from "../workspaces.js";

/**
 * Where this person can open a collection in Source, or nothing when they can't
 * right now. Resolves the recipient against current membership, never a public
 * request value.
 */
export async function sourceAddress(email: string, collection: string, hash: string): Promise<string | undefined> {
  const workspace = currentWorkspace();
  const site = currentSite();
  if (!workspace || !site || !workspacesEnabled()) return;
  let slug = workspace.slug;
  if (agencyEnabled()) {
    const { doc } = await loadAgency({ fresh: true });
    const client = doc.workspaces.find(({ key }) => key === workspace.key);
    const person = findPersonByEmail(doc, email);
    if (!client || !person || !canOpenSite(doc, person.id, client, site.slug)) return;
    const role = workspaceRole(doc, person.id, client);
    if (!role || !mayViewCollection(collection, { ...person, scope: "cms", role })) return;
    slug = client.slug;
  } else {
    if (!workspace.members.includes(email)) return;
    if (getCmsAuthMode() === "env" && !getCmsEditors().some((member) => member.email === email)) return;
    if (!mayViewCollection(collection, { id: email, email, scope: "cms", name: "" })) return;
  }
  return new URL(`/workspaces/${slug}/${site.slug}${hash}`, cmsOrigin()).href;
}

export const inboxAddress = (email: string) => sourceAddress(email, "form-submissions", "#forms/");
