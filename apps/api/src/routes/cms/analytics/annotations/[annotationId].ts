import { changeAnnotation, readAnnotationId, readAnnotationInput, removeAnnotation } from "../../../../services/analytics/annotations.js";
import { requireCmsAuth } from "../../../../services/auth/sessions.js";
import { ok, readJsonBody, withApi } from "../../../../services/http.js";
import { limitRequest } from "../../../../services/request-limit.js";

export default withApi(["PATCH", "DELETE"], async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  const editor = requireCmsAuth(request);
  const id = readAnnotationId(request.query.annotationId);
  const input = request.method === "PATCH" ? readAnnotationInput(readJsonBody(request)) : undefined;
  await limitRequest(request, "analytics", editor.id, 300, { siteWide: false, perAddress: 600 });
  if (input) {
    ok(response, await changeAnnotation(id, input));
    return;
  }
  await removeAnnotation(id);
  ok(response, { id });
}, "required", "analytics");
