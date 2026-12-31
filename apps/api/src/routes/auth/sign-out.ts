import { ok, withApi } from "../../services/http.js";
import { endLogins } from "../../services/auth/service.js";

/**
 * POST /api/auth/sign-out -> { ok: true }
 *
 * Ends every login this person has here, so a copy of this one, or one left
 * open on another device, stops working too. A login that already ended, or no
 * login at all, is still signed out.
 */
export default withApi(["POST"], async (request, response) => {
  await endLogins(request);
  ok(response, { ok: true });
}, "optional");
