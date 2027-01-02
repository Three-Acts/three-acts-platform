import { propertyName } from "../../../services/analytics/google.js";
import { requireProperty } from "../../../services/analytics/reports.js";
import { requireCmsAuth } from "../../../services/auth/sessions.js";
import { ok, withApi } from "../../../services/http.js";
import { limitRequest } from "../../../services/request-limit.js";

/** The Google Analytics property the website's reports come from. */
export default withApi(["GET"], async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  const editor = requireCmsAuth(request);
  const id = requireProperty();
  await limitRequest(request, "analytics", editor.id, 300, { siteWide: false, perAddress: 600 });
  ok(response, { id, name: await propertyName(id) });
}, "required", "analytics");
