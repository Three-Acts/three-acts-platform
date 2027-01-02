import { CmsError } from "../../../domains/cms-schema/index.js";
import { requireCmsAuth } from "../../../services/auth/sessions.js";
import { moveAssets } from "../../../services/cms/service.js";
import { ok, readJsonBody, withApi } from "../../../services/http.js";

/** Puts files of this site's library in one folder, all of them or none on a shared site. */
export default withApi(["POST"], async (request, response) => {
  requireCmsAuth(request);
  response.setHeader("Cache-Control", "private, no-store");
  const body = readJsonBody<{ ids: string[]; folder: string }>(request);
  if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 1000 || body.ids.some(id => typeof id !== "string" || !id)) {
    throw new CmsError("validation", "Choose up to 1,000 files to move.");
  }
  if (typeof body.folder !== "string") throw new CmsError("validation", "Choose a folder, or an empty one for the top of Assets.");
  ok(response, { records: await moveAssets(body.ids, body.folder) });
}, "required");
