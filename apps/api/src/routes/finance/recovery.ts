import { requireFinanceAdministrator } from "../../services/finance/recovery-auth.js";
import { recoverSite, recoveryQueue } from "../../services/finance/recovery.js";
import { ok, withApi } from "../../services/http.js";

export default withApi(["GET", "POST"], async (request, response) => {
  requireFinanceAdministrator(request);
  ok(response, request.method === "GET" ? await recoveryQueue() : await recoverSite());
}, "required");
