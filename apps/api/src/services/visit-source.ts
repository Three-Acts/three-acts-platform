import type { VercelRequest } from "@vercel/node";
import { readVisitSource, VISIT_SOURCE_HEADER } from "../contracts/analytics/index.js";

/** Where the visitor came from, ready to store. Undefined when the website sent nothing that can be used, which never stops what they send. */
export function visitSourceOf(request: Pick<VercelRequest, "headers">): string | undefined {
  const visit = readVisitSource(request.headers?.[VISIT_SOURCE_HEADER.toLowerCase()]);
  return visit ? JSON.stringify(visit) : undefined;
}
