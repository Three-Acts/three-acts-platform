import { ApiRequestError } from "@three-acts/sdk";
import type { AnalyticsReport, ChartAnnotation } from "@three-acts/sdk/analytics";
import { formsApiPaths, type AddBookingRequest, type ChangeBookingRequest } from "@three-acts/sdk/forms";
import { annotationPath, annotationsPath, PROPERTY_PATH, reportPath, type ReportProperty } from "./analytics";
import { CmsError, cmsApiPaths, listRecordsQuery, MAX_DIRECT_ASSET_UPLOAD_BYTES } from "./types";
import type {
  AssetUploadResult,
  AwayRedirect,
  CmsBackend,
  CmsCollectionSummary,
  CmsErrorCode,
  CmsRecord,
  CmsRecordValue,
  CreateRecordBody,
  CustomerDataReview,
  CustomerReviewQuery,
  DeletePersonDetails,
  ImportPeopleBody,
  ImportPeopleResult,
  ImportRecordsBody,
  ImportRecordsOptions,
  ImportUpdateResult,
  InvitePeopleBody,
  InvitePeopleResult,
  JournalRebuildFailure,
  JournalWriteResult,
  ListRecordsOptions,
  ListRecordsResult,
  LocalReleaseStatus,
  PrepareAssetUploadBody,
  PreparedAssetUpload,
  PublishBody,
  PublishScope,
  PublishTarget,
  PersonDetails,
  PersonDetailsQuery,
  ReportJournalFailures,
  RequestedStatus,
  SaveRecordBody,
  SaveRecordOptions,
  SetPublishStatusBody,
  SiteDeployStatus,
  SiteDeployStatusQuery,
  SiteDeployTrigger,
  SitePerson,
  SitePersonAction,
  SitePersonActionResult,
  SitePersonImport,
  MemberRole,
  SitePublishing,
  UnpublishReview,
  UnpublishReviewBody,
  UploadAssetBody
} from "./types";
import { readFileAsBase64 } from "../lib/read-file";
import { withoutPhotoDetails } from "../lib/photo-details";

export type RestCmsBackendOptions = {
  apiFetch: <TData>(path: `/${string}`, init?: RequestInit) => Promise<TData>;
};

const KNOWN_CODES = new Set<CmsErrorCode>([
  "not_found",
  "validation",
  "conflict",
  "forbidden",
  "unauthorized",
  "readonly",
  "unavailable",
  "unknown"
]);

function toCmsErrorCode(code: string): CmsErrorCode {
  return KNOWN_CODES.has(code as CmsErrorCode) ? (code as CmsErrorCode) : "unknown";
}

/** Maps a shared-client failure onto the typed error the rest of the CMS branches on. */
function toCmsError(error: unknown): CmsError {
  if (error instanceof CmsError) {
    return error;
  }

  if (error instanceof ApiRequestError) {
    if (error.kind === "api") {
      // Keep the envelope's `details` (e.g. `{ field }` on a validation error).
      const { details } = error;
      const mapped = new CmsError(toCmsErrorCode(error.code), error.message, details === undefined ? { status: error.status } : { status: error.status, details });
      // The wording is chosen from how the request failed (describeCmsError).
      return Object.assign(mapped, { cause: error });
    }

    // network / timeout / unreadable: the API never gave us a usable answer.
    return Object.assign(new CmsError("unavailable", error.message, { status: error.status }), { cause: error });
  }

  return new CmsError("unknown", error instanceof Error ? error.message : "API request failed.");
}

function jsonInit(body: unknown, method: "POST" | "PUT" | "PATCH" = "POST"): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  };
}

async function putAsset(target: Extract<PreparedAssetUpload, { mode: "direct" }>, file: File): Promise<AssetUploadResult> {
  let response: Response;
  try {
    response = await fetch(target.uploadUrl, {
      method: "PUT",
      headers: target.headers,
      body: file,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10 * 60 * 1000)
    });
  } catch {
    throw new CmsError("unavailable", "Could not upload to Cloudflare. Check your connection and try again.");
  }
  if (!response.ok) {
    throw new CmsError("unavailable", `Cloudflare did not accept the upload (HTTP ${response.status}). Try again.`);
  }
  return target.asset;
}

/**
 * Backend that talks to the platform’s `/api/cms/*` endpoints (see `cmsApiPaths` in
 * `@three-acts/authoring/cms`) through the injected `apiFetch`, which already
 * attaches the bearer token, the timeout and the envelope parsing. Failures
 * arrive as `ApiRequestError` and are mapped onto `CmsError` codes here so the
 * workspace logic stays backend-agnostic.
 */
export function createRestCmsBackend(options: RestCmsBackendOptions): CmsBackend {
  async function cmsRequest<TData>(path: `/${string}`, init?: RequestInit): Promise<TData> {
    try {
      return await options.apiFetch<TData>(path, init);
    } catch (error) {
      throw toCmsError(error);
    }
  }

  async function journalWrite<T extends object>(collection: string, path: `/${string}`, init: RequestInit, report?: ReportJournalFailures) {
    if (!report || !["articles", "authors", "article-categories"].includes(collection)) return cmsRequest<T>(path, init);
    const result = await cmsRequest<JournalWriteResult<T>>(`${path}?journalDelivery=1`, init);
    if ("committed" in result) {
      report(result.journalRebuildFailures);
      return result.committed;
    }
    return result;
  }

  const publishingPath = (target?: PublishTarget) =>
    target ? `${cmsApiPaths.publishing()}/${target}` as const : cmsApiPaths.publishing();

  return {
    name: "rest",

    data: {
      markSubmissionRead(recordId: string) {
        return cmsRequest<CmsRecord>(cmsApiPaths.record("form-submissions", recordId), jsonInit({ action: "mark-read" }));
      },

      markSubmissionSpam(recordId: string) {
        return cmsRequest<CmsRecord>(cmsApiPaths.record("form-submissions", recordId), jsonInit({ action: "spam" }));
      },
      markSubmissionNotSpam(recordId: string) {
        return cmsRequest<CmsRecord>(cmsApiPaths.record("form-submissions", recordId), jsonInit({ action: "not-spam" }));
      },

      addBooking(booking: AddBookingRequest) {
        return cmsRequest<CmsRecord>(formsApiPaths.bookings(), jsonInit(booking));
      },

      changeBooking(recordId: string, change: ChangeBookingRequest) {
        return cmsRequest<CmsRecord>(formsApiPaths.booking(recordId), jsonInit(change));
      },

      listCollections() {
        return cmsRequest<CmsCollectionSummary[]>(cmsApiPaths.collections());
      },

      async collectionVersion(collectionId: string) {
        return (await cmsRequest<{ version: string }>(`/cms/changes?collectionId=${encodeURIComponent(collectionId)}`)).version;
      },

      async listRecords(collectionId: string, listOptions?: ListRecordsOptions) {
        const read = (options?: ListRecordsOptions) => {
          const query = new URLSearchParams(listRecordsQuery(options));
          if (listOptions?.limit === undefined) query.set("partial", "1");
          return cmsRequest<ListRecordsResult>(`${cmsApiPaths.records(collectionId)}${query.size ? `?${query}` : ""}`);
        };
        const start = listOptions?.offset ?? 0;
        // The host refuses a large answer, so the API sends a long list in parts.
        const readRest = async (first: ListRecordsResult): Promise<ListRecordsResult> => {
          const records = new Map(first.records.map((record) => [record.id, record]));
          let total = first.total;
          for (let next = start + first.records.length; next < total;) {
            // Large items make a part short. The ones after it needn't be.
            const part = await read({ ...listOptions, offset: next, limit: Math.max(first.records.length, 100) });
            if (!part.records.length) break;
            for (const record of part.records) records.set(record.id, record);
            next += part.records.length;
            total = part.total;
          }
          return { ...first, records: [...records.values()], total };
        };
        const first = await read(listOptions);
        if (listOptions?.limit !== undefined || start + first.records.length >= first.total) return first;
        const list = await readRest(first);
        // An item saved in the meantime moves to the front: another comes twice, and that one not at all.
        return start + list.records.length < list.total ? readRest(await read(listOptions)) : list;
      },

      getRecord(collectionId: string, recordId: string) {
        return cmsRequest<CmsRecord>(cmsApiPaths.record(collectionId, recordId));
      },

      createRecord(collectionId: string, values?: Partial<Record<string, CmsRecordValue>>) {
        const body: CreateRecordBody = { values };
        return cmsRequest<CmsRecord>(cmsApiPaths.records(collectionId), jsonInit(body));
      },

      saveRecord(collectionId: string, record: CmsRecord, saveOptions?: SaveRecordOptions) {
        const body: SaveRecordBody = { record, expectedModifiedAt: saveOptions?.expectedModifiedAt, stockFrom: saveOptions?.stockFrom };
        return cmsRequest<CmsRecord>(cmsApiPaths.record(collectionId, record.id), jsonInit(body, "PUT"));
      },

      async deleteRecord(collectionId: string, recordId: string, report?: ReportJournalFailures) {
        await journalWrite<{ deleted: true }>(collectionId, cmsApiPaths.record(collectionId, recordId), { method: "DELETE" }, report);
      },

      importRecords(collectionId: string, rows: Array<Record<string, CmsRecordValue>>, options?: ImportRecordsOptions) {
        const body: ImportRecordsBody = { rows, ...options };
        return cmsRequest<CmsRecord[]>(cmsApiPaths.import(collectionId), jsonInit(body));
      },

      importUpdates(collectionId: string, matchField: string, rows: Array<Record<string, CmsRecordValue>>) {
        const body: ImportRecordsBody = { rows, match: matchField };
        return cmsRequest<ImportUpdateResult>(cmsApiPaths.import(collectionId), jsonInit(body));
      },

      publishQueued(collectionId?: string, reviewed?: PublishBody["reviewed"], target?: PublishTarget, version?: string, scope?: PublishScope) {
        const body: PublishBody = { collectionId, reviewed, target, version, ...(scope === "preview" ? { preview: true } : { scope }) };
        return cmsRequest<{ published: number; revision?: string; journalRebuildFailures?: JournalRebuildFailure[] }>(cmsApiPaths.publish(), jsonInit(body));
      },

      setPublishStatus(collectionId: string, recordIds: string[], status: RequestedStatus, redirect?: AwayRedirect | null) {
        const body: SetPublishStatusBody = { recordIds, publishStatus: status, ...(redirect && { redirect }) };
        return cmsRequest<CmsRecord[]>(cmsApiPaths.status(collectionId), jsonInit(body));
      },

      reviewUnpublish(collectionId: string, recordIds: string[], redirect?: AwayRedirect | null) {
        const body: UnpublishReviewBody = { recordIds, ...(redirect && { redirect }) };
        return cmsRequest<UnpublishReview>(cmsApiPaths.unpublish(collectionId), jsonInit(body));
      }
    },

    storage: {
      async uploadAsset(collectionId: string, fieldKey: string, original: File): Promise<AssetUploadResult> {
        if (original.size === 0) {
          throw new CmsError("validation", `“${original.name}” is empty. Choose another file.`);
        }
        if (original.size > MAX_DIRECT_ASSET_UPLOAD_BYTES) {
          throw new CmsError("validation", `${original.name} exceeds the 100 MiB upload limit.`);
        }
        const file = await withoutPhotoDetails(original);

        const path = cmsApiPaths.asset(collectionId, fieldKey);
        const metadata = {
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          size: file.size
        };
        const prepare: PrepareAssetUploadBody = { ...metadata, mode: "prepare" };
        const target = await cmsRequest<PreparedAssetUpload>(path, jsonInit(prepare));
        if (target.mode === "direct") return putAsset(target, file);

        const body: UploadAssetBody = { ...metadata, data: await readFileAsBase64(file) };
        return cmsRequest<AssetUploadResult>(path, jsonInit(body));
      }
    },

    analytics: {
      property(signal) {
        return cmsRequest<ReportProperty>(PROPERTY_PATH, { signal });
      },
      report(query, signal) {
        return cmsRequest<AnalyticsReport>(reportPath(query), { signal });
      },
      annotations(days, signal) {
        return cmsRequest<ChartAnnotation[]>(annotationsPath(days), { signal });
      },
      saveAnnotation(annotation, id) {
        return id ? cmsRequest<ChartAnnotation>(annotationPath(id), jsonInit(annotation, "PATCH")) : cmsRequest<ChartAnnotation>(annotationsPath(), jsonInit(annotation));
      },
      async deleteAnnotation(id) {
        await cmsRequest(annotationPath(id), { method: "DELETE" });
      }
    },

    people: {
      listPeople() {
        return cmsRequest<SitePerson[]>(cmsApiPaths.people());
      },
      getPerson(personId: string) {
        return cmsRequest<SitePerson>(cmsApiPaths.person(personId));
      },
      async deletePerson(personId: string) {
        await cmsRequest<{ deleted: true }>(cmsApiPaths.person(personId), { method: "DELETE" });
      },
      personDetails(query: PersonDetailsQuery) {
        return cmsRequest<PersonDetails>(cmsApiPaths.personDetails(), jsonInit(query));
      },
      async deletePersonDetails(request: DeletePersonDetails) {
        await cmsRequest<{ deleted: true }>(cmsApiPaths.deletePersonDetails(), jsonInit(request));
      },
      reviewCustomerData(query: CustomerReviewQuery) {
        return cmsRequest<CustomerDataReview>(cmsApiPaths.reviewCustomerData(), jsonInit(query));
      },
      personAction(personId: string, action: SitePersonAction) {
        return cmsRequest<SitePersonActionResult>(cmsApiPaths.personAction(personId, action), { method: "POST" });
      },
      importPeople(people: SitePersonImport[]) {
        const body: ImportPeopleBody = { people };
        return cmsRequest<ImportPeopleResult>(cmsApiPaths.importPeople(), jsonInit(body));
      },
      async listMemberRoles() {
        return (await cmsRequest<{ roles: MemberRole[] }>("/cms/members")).roles;
      },
      invitePeople(ids: string[]) {
        const body: InvitePeopleBody = { ids };
        return cmsRequest<InvitePeopleResult>(cmsApiPaths.invitePeople(), jsonInit(body));
      }
    },

    publishing: {
      localRelease(command) {
        return cmsRequest<LocalReleaseStatus>(cmsApiPaths.localRelease(), command ? jsonInit(command) : undefined);
      },
      get() {
        return cmsRequest<SitePublishing>(cmsApiPaths.publishing());
      },
      addDomain(name, target) {
        return cmsRequest<SitePublishing>(`${publishingPath(target)}/domains`, jsonInit({ name }));
      },
      domainAction(name, action, target) {
        return cmsRequest<SitePublishing>(`${publishingPath(target)}/domains/${encodeURIComponent(name)}/${action}`, { method: "POST" });
      },
      removeDomain(name, target) {
        return cmsRequest<SitePublishing>(`${publishingPath(target)}/domains/${encodeURIComponent(name)}`, { method: "DELETE" });
      },
      reconcileAddress(name: string) {
        return cmsRequest<SitePublishing>(`${cmsApiPaths.domain(name)}/reconcile`, { method: "POST" });
      },
      prepareDeploy(target, revision, version) {
        const params = new URLSearchParams({ target, ...(revision ? { revision } : {}), ...(version ? { version } : {}) });
        return cmsRequest<Pick<SiteDeployTrigger, "triggeredAt" | "revision">>(`${cmsApiPaths.deploy()}?${params}`, { cache: "no-store" });
      },
      branches(target) {
        return cmsRequest<string[]>(`${publishingPath(target)}/branches`);
      },
      setBranch(target, branch, version) {
        return cmsRequest<SitePublishing>(`${publishingPath(target)}/branches`, jsonInit({ branch, version }));
      },
      deploy(revision, target, version) {
        return cmsRequest<SiteDeployTrigger>(cmsApiPaths.deploy(), revision || target ? jsonInit({ revision, target, version }) : { method: "POST" });
      },
      deployStatus(query: SiteDeployStatusQuery) {
        const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
        return cmsRequest<SiteDeployStatus>(`${cmsApiPaths.deployStatus()}${params.size ? `?${params}` : ""}`);
      }
    }
  };
}
