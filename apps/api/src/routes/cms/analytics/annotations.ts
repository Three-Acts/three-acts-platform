import { addAnnotation, readAnnotationInput, readAnnotations } from "../../../services/analytics/annotations.js";
import { readPeriod } from "../../../services/analytics/reports.js";
import { requireCmsAuth } from "../../../services/auth/sessions.js";
import { ok, readJsonBody, withApi } from "../../../services/http.js";
import { limitRequest } from "../../../services/request-limit.js";

/** Notes on the days of the website's reports, kept by its analytics provider. */
export default withApi(["GET", "POST"], async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  const editor = requireCmsAuth(request);
  const run = request.method === "GET"
    ? readAnnotations.bind(null, readPeriod(request.query))
    : addAnnotation.bind(null, readAnnotationInput(readJsonBody(request)));
  await limitRequest(request, "analytics", editor.id, 300, { siteWide: false, perAddress: 600 });
  ok(response, await run());
}, "required", "analytics");
