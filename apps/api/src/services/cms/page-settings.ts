import type { PageRouteManifest } from "../../domains/cms-schema/index.js";
import { getDataStore } from "./resolve-store.js";
import { createSystemRecords, getCollectionOrThrow } from "./service.js";
import { siteWrite } from "./shared-store.js";

/**
 * Gives every page of the live website its settings, so nobody has to add them
 * by hand. They start empty, which means the page keeps the title, description
 * and sharing details from the website's code. They are drafts because there is
 * nothing to publish: the website doesn't change and needs no new build.
 *
 * Reading Pages never fails because of this. Source still offers to add the
 * settings of a page that is left without.
 */
export async function addPageSettings({ routes }: PageRouteManifest): Promise<void> {
  try {
    await siteWrite(async () => {
      const { records } = await getDataStore().listRecords(getCollectionOrThrow("page-settings"), {});
      const saved = new Set(records.map(({ values }) => values.pagePath));
      const missing = routes.filter(({ path }) => !saved.has(path));
      await createSystemRecords("page-settings", missing.map(({ path, title }) => ({ pageName: title, pagePath: path })), "draft");
    });
  } catch (error) {
    // Name the reason only. A provider's message can hold connection details.
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unavailable";
    console.warn(`[cms] couldn’t add settings for new pages (${code})`);
  }
}
