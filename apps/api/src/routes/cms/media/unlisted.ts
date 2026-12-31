import { requireOperator } from "../../../services/auth/operations.js";
import { addUnlistedFiles, countUnlistedFiles } from "../../../services/cms/service.js";
import { ok, withApi } from "../../../services/http.js";

/**
 * GET counts the stored files that Assets doesn't show. POST adds a batch of
 * them. Repeat it until nothing remains.
 */
export default withApi(["GET", "POST"], async (request, response) => {
  requireOperator(request, "unlisted-files");
  response.setHeader("Cache-Control", "private, no-store");
  ok(response, request.method === "POST" ? await addUnlistedFiles() : await countUnlistedFiles());
}, "required");
