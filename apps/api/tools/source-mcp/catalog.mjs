import { registerTools } from "./client.mjs";
import { directory } from "./directory.mjs";
import { content, richText } from "./content.mjs";
import { media } from "./media.mjs";
import { forms } from "./forms.mjs";
import { operations } from "./operations.mjs";
import { analytics } from "./analytics.mjs";
import { siteSetup } from "./site-setup.mjs";
import { publishing } from "./publishing.mjs";

export const serverInfo = { name: "three_acts_source", title: "Three Acts Source", version: "2.0.0" };
export const serverOptions = {
  instructions: "Source manages website content. Layout and design live in the website's code." +
    " You can do what the person who connected you can do, and nothing more. get_my_access says what that is. " + richText +
    " Long values in list_items and review_queue are previews: read get_item before changing one." +
    " Write dates year first, such as 2027-02-01 or 2027-02-01T19:30. Both are on the site’s own clock, its timeZone in list_sites, or UTC without one. Dates you read are UTC, and one ending in Z is taken as UTC. 01/02/2027 is refused: ask which part is the day." +
    " A site’s languages are in its settings, such as languages: \"es, ar\". An item’s translations field holds them all as JSON text by language and field key," +
    " such as {\"es\":{\"title\":\"Hola\"}}, and the update tools replace it as a whole, so keep the languages already there." +
    " An import_items call with match adds to it instead: only the texts it sends change, and an empty text removes that one." +
    " Words that aren’t in Source are in the website’s code, in src/text."
};

export function registerCatalog(server, options) {
  const tools = registerTools(server, options);
  directory(tools);
  content(tools);
  media(tools);
  forms(tools);
  publishing(tools);
  analytics(tools);
  siteSetup(tools);
  operations(tools);
}
