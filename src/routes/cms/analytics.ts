import { readReport, readReportRequest } from "../../services/analytics/reports.js";
import { requireCmsAuth } from "../../services/auth/sessions.js";
import { ok, withApi } from "../../services/http.js";

/** Visitor reports for the website in the request, read from its analytics provider. */
export default withApi(["GET"], async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  requireCmsAuth(request);
  ok(response, await readReport(readReportRequest(request.query)));
}, "required", "analytics");
