import type { VercelRequest } from "@vercel/node";
import { requireOperator } from "../auth/operations.js";
import { authenticate } from "../auth/sessions.js";
import { ApiError } from "../http.js";
import { agencyEnabled, workspaceEnv } from "../workspaces.js";

/** The review list names customers, and what happens to a payment is a person's decision. Returns who it is. */
export function requireFinanceAdministrator(request: VercelRequest): string {
  if (authenticate(request)?.scope !== "cms") throw new ApiError(401, "unauthorized", "Sign in as an administrator.");
  const actor = requireOperator(request, "finance");
  if (!agencyEnabled() && !workspaceEnv("CMS_ADMINS")?.split(",").some((email) => email.trim().toLowerCase() === actor.email.toLowerCase())) {
    throw new ApiError(403, "forbidden", "Finance requires a site administrator.");
  }
  return actor.email;
}
