import { ok, withApi } from "../../services/http.js";
import { mayOperate } from "../../services/auth/operations.js";
import { requireAuth } from "../../services/auth.js";
import { localScheduleAvailable } from "../../services/publishing/local-release.js";
import { getPublishing } from "../../services/publishing/service.js";
import { settlePublication } from "../../services/publishing/settle.js";
import { sharedCms } from "../../services/workspaces.js";
import { domainSettings } from "../../services/publishing/domain-address.js";

/** GET /api/cms/publishing -> SitePublishing (staging address, custom domains, latest build) */
export default withApi(["GET"], async (request, response) => {
  const actor = requireAuth(request);
  // Nobody may have followed the last publish to its end.
  const settled = await settlePublication().catch((error: unknown) => {
    console.error("[publish] couldn’t settle the last publish", error);
    return null;
  });
  const info = await getPublishing();
  ok(response, {
    ...info,
    ...(sharedCms() && { requeues: true }),
    ...(settled && { waiting: settled.state }),
    ...(localScheduleAvailable(actor) ? { localSchedule: true } : {}),
    ...(!mayOperate(actor) ? { managesDomains: false } : info.connected ? { domainSettings: domainSettings() } : {})
  });
}, "required");
