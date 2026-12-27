import type { VercelRequest } from "@vercel/node";
import type { ListRecordsOptions } from "../../domains/cms-schema/index.js";
import { ApiError } from "../http.js";

const MAX_LIMIT = 500;

const readStringParam = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

const readIntParam = (value: unknown, name: string): number | undefined => {
  const raw = readStringParam(value);
  if (raw === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(raw)) {
    throw new ApiError(400, "invalid_query", `${name} must be a non-negative integer.`);
  }
  return Number(raw);
};

/** Parse the shared query for site and project published collection reads. */
export function publishedCollectionQuery(request: Pick<VercelRequest, "query">): { collectionId: string; options: ListRecordsOptions } {
  const collectionId = readStringParam(request.query.collectionId);
  if (!collectionId) {
    throw new ApiError(400, "invalid_query", "collectionId is required.");
  }

  const sortKey = readStringParam(request.query.sortKey);
  const sortDirectionRaw = readStringParam(request.query.sortDirection);
  if (sortDirectionRaw !== undefined && sortDirectionRaw !== "asc" && sortDirectionRaw !== "desc") {
    throw new ApiError(400, "invalid_query", "sortDirection must be 'asc' or 'desc'.");
  }

  const limit = readIntParam(request.query.limit, "limit");
  if (limit !== undefined && (limit < 1 || limit > MAX_LIMIT)) {
    throw new ApiError(400, "invalid_query", `limit must be between 1 and ${MAX_LIMIT}.`);
  }
  const offset = readIntParam(request.query.offset, "offset");

  const options: ListRecordsOptions = {
    sort: sortKey ? { key: sortKey, direction: sortDirectionRaw === "asc" ? "asc" : "desc" } : undefined,
    limit,
    offset
  };

  return { collectionId, options };
}

/** The host refuses a response over 4.5 MB, and an item carries every language. */
const RESPONSE_BYTES = 3_500_000;

/** Ends a page early rather than failing a website's build. A client asks for the rest by its offset. */
export function withinResponse<T extends { records: unknown[] }>(page: T, limit = RESPONSE_BYTES): T {
  let size = 0;
  const end = page.records.findIndex((record) => (size += Buffer.byteLength(JSON.stringify(record))) > limit);
  return end < 0 ? page : { ...page, records: page.records.slice(0, Math.max(end, 1)) };
}
