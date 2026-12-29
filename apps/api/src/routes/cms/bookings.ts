import { mayManageSubmissions } from "../../services/auth/operations.js";
import { requireCmsAuth } from "../../services/auth/sessions.js";
import { addBooking } from "../../services/forms/bookings.js";
import { ApiError, json, readJsonBody, withApi } from "../../services/http.js";

/** POST /api/cms/bookings body AddBookingRequest -> CmsRecord */
export default withApi(["POST"], async (request, response) => {
  if (!mayManageSubmissions(requireCmsAuth(request))) throw new ApiError(403, "forbidden", "A site administrator is required.");
  response.setHeader("Cache-Control", "no-store");
  json(response, 201, { ok: true, data: await addBooking(readJsonBody(request)) });
}, "required", "forms");
