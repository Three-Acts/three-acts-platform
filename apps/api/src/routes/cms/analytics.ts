import { readReport, readReportRequest, readZone } from "../../services/analytics/reports.js";
import { requireCmsAuth } from "../../services/auth/sessions.js";
import { ok, withApi } from "../../services/http.js";
import { limitRequest } from "../../services/request-limit.js";

/** Visitor reports for the website in the request, read from its analytics provider, beside the platform's own count of form submissions. */
export default withApi(["GET"], async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  const editor = requireCmsAuth(request);
  const report = readReportRequest(request.query);
  const zone = readZone(request.query.zone);
  // Google's quota belongs to the whole website, so one person can't use it up.
  await limitRequest(request, "analytics", editor.id, 300, { siteWide: false, perAddress: 600 });
  ok(response, await readReport(report, zone));
}, "required", "analytics");
