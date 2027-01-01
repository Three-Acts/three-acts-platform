import type { JournalRebuildFailure } from "../../domains/cms-schema/index.js";
import { recordSitePublish } from "../agency/service.js";
import { finishPublish } from "../cms/service.js";
import { sharedStore } from "../cms/shared-store.js";
import { ApiError } from "../http.js";
import { getDeploymentStatus, type DeploymentStatus } from "../vercel.js";
import { agencyEnabled, sharedCms } from "../workspaces.js";
import { replacedByNewerBuild, servesLatestPublication, verifiedLiveSince, verifyDeployments } from "./revision.js";
import { requireDestination } from "./service.js";
import type { WaitingBuild, WaitingPublication } from "./waiting.js";

/**
 * A publish to Production changes the content, then waits for the website build
 * that uses it. Its items show as queued until that build is live. A failed
 * build puts them, and the live content, back as they were.
 *
 * Source follows the build and `/api/deploy-status` settles it. When nobody was
 * following, `settlePublication` does it the next time someone opens the site.
 */
export type Settled =
  | { state: "live"; journalRebuildFailures?: JournalRebuildFailure[] }
  | { state: "failed" }
  | { state: "building"; since: string };

/** A build is asked for right after the publish. Without one, the request never arrived. */
const NO_BUILD_MS = 10 * 60_000;
/** Longer than a website takes to build and to replace the old one everywhere. */
const BUILD_MS = 30 * 60_000;

const waitingPublication = async () => sharedCms() ? sharedStore().waitingPublication() : null;
export const publicationWaits = async () => Boolean(await waitingPublication());
const age = (since: string) => Date.now() - Date.parse(since);

/** Only the request that settled the publish does what follows, so nothing happens twice. */
async function confirm({ startedAt, actor, changed }: WaitingPublication): Promise<Settled> {
  if (!await sharedStore().confirmPublication(startedAt)) return { state: "live" };
  if (agencyEnabled()) await recordSitePublish(actor);
  const journalRebuildFailures = await finishPublish(changed, startedAt);
  return { state: "live", ...(journalRebuildFailures.length && { journalRebuildFailures }) };
}

/** Another build can have put the same content live. Then it did get published. */
async function giveBack(publication: WaitingPublication): Promise<Settled> {
  if (verifyDeployments()) {
    const address = await requireDestination("production").catch(() => undefined);
    if (address && await servesLatestPublication(address)) return confirm(publication);
  }
  await sharedStore().undoPublication(publication.startedAt);
  return { state: "failed" };
}

/** The website shows this publish. Name the build when only its state is known, not what the website shows. */
export async function publicationIsLive(buildId?: string): Promise<JournalRebuildFailure[] | undefined> {
  const publication = await waitingPublication();
  if (!publication || (buildId && publication.build?.id && publication.build.id !== buildId)) return undefined;
  const settled = await confirm(publication);
  return settled.state === "live" ? settled.journalRebuildFailures : undefined;
}

/** This build failed. It says nothing about a publish that waits for another one. */
export async function publicationFailed(buildId?: string): Promise<Settled | null> {
  const publication = await waitingPublication();
  if (!publication || (buildId && publication.build?.id && publication.build.id !== buildId)) return null;
  return giveBack(publication);
}

/**
 * The build asked for at `since` didn't start. `certain` when the host said so,
 * rather than leaving the request unanswered. A publish that already waits for
 * another build keeps waiting.
 */
export async function buildNotStarted(since: string, certain = true): Promise<void> {
  const publication = await waitingPublication();
  if (!publication) return;
  const { build } = publication;
  if (!build || (certain && build.since === since && !build.id)) await giveBack(publication);
}

/** Before asking for a build, so a lost answer can still be checked. */
export async function expectBuild(build: WaitingBuild): Promise<void> {
  const publication = await waitingPublication();
  if (publication && !publication.build) await sharedStore().waitForBuild(publication.startedAt, build);
}

/** The newest build is the one that decides. */
export async function waitForBuild(build: WaitingBuild): Promise<void> {
  const publication = await waitingPublication();
  if (publication) await sharedStore().waitForBuild(publication.startedAt, build);
}

async function isLive(build: DeploymentStatus, revision: string | undefined) {
  if (!verifyDeployments()) return true;
  const address = await requireDestination("production");
  return Boolean(await verifiedLiveSince(build.id, revision, { address })) || replacedByNewerBuild(revision, build.createdAt, { address });
}

/** Looks up how the build of a waiting publish went. Null when none is waiting. */
export async function settlePublication(): Promise<Settled | null> {
  const publication = await waitingPublication();
  if (!publication) return null;
  const building: Settled = { state: "building", since: publication.startedAt };
  const { build, startedAt } = publication;
  if (!build) return age(startedAt) > NO_BUILD_MS ? giveBack(publication) : building;
  const { revision, ...query } = build;
  const late = age(build.since) > BUILD_MS;
  let status: DeploymentStatus;
  try {
    status = await getDeploymentStatus({ target: "production", ...query });
  } catch (error) {
    // Only a build that is gone counts as failed. An unanswered question doesn't.
    return late && error instanceof ApiError && error.status === 404 ? giveBack(publication) : building;
  }
  switch (status.state) {
    case "ERROR":
    case "CANCELED":
      return giveBack(publication);
    case "READY":
      // A finished build that can't be verified has most likely replaced the old website by now.
      return late || await isLive(status, revision) ? confirm(publication) : building;
    case "unconfigured":
      // Nothing can tell how the build went.
      return confirm(publication);
    case "pending":
    case "unknown":
      return late ? giveBack(publication) : building;
    default:
      return building;
  }
}
