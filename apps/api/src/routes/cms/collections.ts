import { ok, withApi } from "../../services/http.js";
import { mayManageSubmissions, mayViewCollection } from "../../services/auth/operations.js";
import { formBuilderId } from "../../services/forms/publication.js";
import { bookingSettings } from "../../services/forms/bookings.js";
import { requireAuth } from "../../services/auth.js";
import { listCollections } from "../../services/cms/service.js";

/** GET /api/cms/collections -> CmsCollectionSummary[] */
export default withApi(["GET"], async (request, response) => {
  const actor = requireAuth(request);
  response.setHeader("Cache-Control", "no-store");
  const collections = await listCollections((id) => mayViewCollection(id, actor));
  ok(response, collections.map((collection) => {
    if (collection.id !== "form-submissions") return collection;
    const bookings = bookingSettings();
    return mayManageSubmissions(actor)
      ? { ...collection, ...bookings, submissionAccess: "manage", formBuilder: formBuilderId() }
      : { ...collection, ...bookings, submissionAccess: "read", importable: false };
  }));
}, "required");
