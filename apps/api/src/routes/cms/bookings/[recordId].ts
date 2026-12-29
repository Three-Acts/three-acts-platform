import { mayManageSubmissions } from "../../../services/auth/operations.js";
import { requireCmsAuth } from "../../../services/auth/sessions.js";
import { changeBooking } from "../../../services/forms/bookings.js";
import { ApiError, ok, readJsonBody, withApi } from "../../../services/http.js";

/** POST /api/cms/bookings/:recordId body ChangeBookingRequest -> CmsRecord (409 when the new time is taken) */
export default withApi(["POST"], async (request, response) => {
  if (!mayManageSubmissions(requireCmsAuth(request))) throw new ApiError(403, "forbidden", "A site administrator is required.");
  const { recordId } = request.query;
  if (typeof recordId !== "string") throw new ApiError(400, "invalid_query", "recordId is required.");
  response.setHeader("Cache-Control", "no-store");
  ok(response, await changeBooking(recordId, readJsonBody(request)));
}, "required", "forms");
