import { readAvailability } from "../../services/forms/bookings.js";
import { ok, withApi } from "../../services/http.js";
import { limitRequest } from "../../services/request-limit.js";

/** GET /api/forms/availability?form= -> BookingAvailability. The times that are taken, never by whom. */
export default withApi(["GET"], async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  await limitRequest(request, "forms-availability", undefined, 0, { siteWide: false, perAddress: 200 });
  ok(response, await readAvailability(request.query?.form));
}, "required", "forms");
