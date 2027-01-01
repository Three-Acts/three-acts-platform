import {
  forbidden, invalid, isAgencyAdmin, notFound, type Command, type ProjectSharing, type Site, type Workspace
} from "../../domains/agency/index.js";
import { projectBinding } from "../cms/project-content.js";
import { effectiveSiteFeatures } from "../features.js";
import { shopBindingForSite, shopFeatureConflict } from "../shop/project-binding.js";

/** Without the version that signs shoppers out, which is Source's own. */
type ProjectSetup = { content: ProjectSharing["content"] | null; shop: Omit<NonNullable<ProjectSharing["shop"]>, "sessionVersion"> | null };
type Input = { key: string; projectKey: string; update?: Record<string, unknown> };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function fields(field: string, input: unknown, allowed: string[]): Record<string, unknown> {
  if (!isObject(input) || Object.keys(input).some((name) => !allowed.includes(name))) throw invalid(field, `Send ${allowed.join(", ")}, or null to stop sharing.`);
  return input;
}

const sharesShop = (workspace: Workspace, site: Site) => {
  try {
    return shopBindingForSite(workspace, site) !== null;
  } catch {
    return false;
  }
};

/** Reads or changes what the websites of a project use from one of them. Agency admins only. A part left out keeps its value. */
export const projectSetup: Command<Input, ProjectSetup> = (doc, context, { key, projectKey, update }) => {
  const workspace = doc.workspaces.find((candidate) => candidate.key === key);
  const project = workspace?.projects?.find((candidate) => candidate.key === projectKey);
  if (!isAgencyAdmin(doc, context.actorId)) throw forbidden("Only the agency’s admins can change what a project shares.");
  if (!workspace || !project) throw notFound("This project no longer exists.");

  if (update) {
    const { content, shop } = fields("sharing", update, ["content", "shop"]);
    const sharing: ProjectSharing = { ...project.sharing };
    const before = workspace.sites.filter((site) => sharesShop(workspace, site));
    if (content === null) delete sharing.content;
    else if (content !== undefined) sharing.content = fields("content", content, ["sourceSite", "collections", "journalReaders"]) as ProjectSharing["content"];
    if (shop === null) delete sharing.shop;
    else if (shop !== undefined) {
      const { sourceSite, memberSites } = fields("shop", shop, ["sourceSite", "memberSites"]) as { sourceSite: string; memberSites: string[] };
      sharing.shop = { sourceSite, memberSites, sessionVersion: context.newNonce() };
    }
    project.sharing = sharing;

    try {
      projectBinding(workspace, projectKey);
    } catch {
      throw invalid("content", "Choose a website in this project, its collections, and other websites in the project that publish its articles.");
    }
    if (shop !== undefined) {
      for (const site of workspace.sites.filter((candidate) => candidate.projectKey === projectKey)) {
        let binding;
        try {
          binding = shopBindingForSite(workspace, site);
        } catch {
          throw invalid("shop", "Choose the website that has the shop, and at least one other website in this project.");
        }
        const conflict = shopFeatureConflict(binding, site.slug, effectiveSiteFeatures(key, site));
        if (conflict) throw invalid("shop", conflict);
      }
      // A site that leaves goes back to its own shoppers, and nobody stays signed in across the change.
      for (const site of before) {
        if (!sharesShop(workspace, site)) site.config = { version: 0, ...site.config, shopSession: context.newNonce() };
      }
    }
  }

  const { content = null, shop } = project.sharing ?? {};
  return { content, shop: shop ? { sourceSite: shop.sourceSite, memberSites: shop.memberSites } : null };
};
