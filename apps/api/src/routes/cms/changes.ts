import { mayViewCollection } from "../../services/auth/operations.js";
import { requireCmsAuth } from "../../services/auth/sessions.js";
import { collectionVersion } from "../../services/cms/service.js";
import { ApiError, ok, withApi } from "../../services/http.js";

/**
 * GET /api/cms/changes?collectionId= -> { version }
 * The version differs once something in the collection was saved. Source asks every few seconds, so it reads no content
 * where it can, and isn't logged like opening orders or customers is.
 */
export default withApi(["GET"], async (request, response) => {
  const actor = requireCmsAuth(request);
  const { collectionId } = request.query;
  if (typeof collectionId !== "string" || !collectionId) throw new ApiError(400, "invalid_query", "collectionId is required.");
  if (!mayViewCollection(collectionId, actor)) throw new ApiError(403, "forbidden", "You do not have access to this collection.");
  ok(response, { version: await collectionVersion(collectionId) });
}, "required");
