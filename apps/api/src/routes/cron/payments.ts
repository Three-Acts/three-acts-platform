import { runAutomations } from "../../services/automation/service.js";
import { recoverEverySite } from "../../services/finance/recovery.js";
import { ok, withApi } from "../../services/http.js";
import { checkCronSecret } from "../../services/publishing/schedules.js";
import { sharedCms } from "../../services/workspaces.js";

export default withApi(["GET"], async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  checkCronSecret(request.headers.authorization);
  // Also sends the order emails that failed right after their sale. Neither job waits for or stops the other.
  const [payments, actions] = await Promise.allSettled([recoverEverySite(), sharedCms() ? runAutomations() : undefined]);
  if (payments.status === "rejected") throw payments.reason;
  if (actions.status === "rejected") throw actions.reason;
  ok(response, { ...payments.value, ...(actions.value && { actions: actions.value }) });
});
