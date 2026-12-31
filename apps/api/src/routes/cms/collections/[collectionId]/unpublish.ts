import type { UnpublishReviewBody } from "../../../../domains/cms-schema/index.js";
import { ApiError, ok, readJsonBody, withApi } from "../../../../services/http.js";
import { mayViewCollection, requireCollectionAccess } from "../../../../services/auth/operations.js";
import { reviewUnpublish } from "../../../../services/cms/service.js";

/** POST /api/cms/collections/:collectionId/unpublish  body UnpublishReviewBody -> UnpublishReview. It changes nothing. */
export default withApi(["POST"], async (request, response) => {
  const actor = requireCollectionAccess(request);
  const { collectionId } = request.query;
  if (typeof collectionId !== "string" || !collectionId) {
    throw new ApiError(400, "invalid_query", "collectionId is required.");
  }
  const { recordIds, redirect } = readJsonBody<UnpublishReviewBody>(request);
  ok(response, await reviewUnpublish(collectionId, recordIds, (id) => mayViewCollection(id, actor), redirect));
}, "required");
