import type { ReactNode } from "react";
import { campaignName, isPaidCampaign, readVisitSource, type VisitCampaign } from "@three-acts/sdk/analytics";
import type { CmsRecordValue } from "../../cms/types";
import { formatDateTime } from "../../lib/format";
import { Arrival, VisitPages } from "./visit-source";

export const VISIT_SOURCE_TITLE = "Where they came from";

export type VisitSourceRow = { key: string; kind: "ad" | "link" | "unknown"; label: string; value: ReactNode };

/** What brought someone, each with the pages it led to, as rows for a list of details. None when the website didn't say. */
export function visitSourceRows(input: CmsRecordValue | undefined): VisitSourceRow[] {
  const visit = readVisitSource(input);
  if (!visit) return [];
  const { ads, day: firstDay, pages, referrer, skipped } = visit;
  const dateOf = (day?: string) => day && formatDateTime(`${day}T12:00`, { dateOnly: true });
  // Pages left out of a long visit came right after the first one.
  const opened = (from: number, to = pages.length) => from < Math.min(to, pages.length) ? <VisitPages pages={pages.slice(from, to)} skipped={from ? 0 : skipped} /> : null;
  if (!ads.length) return [{
    key: "website", kind: referrer ? "link" : "unknown", label: "Came from",
    value: referrer ? <Arrival date={dateOf(firstDay)} name={referrer}>{opened(0)}</Arrival>
      : <Arrival date={dateOf(firstDay)} name="Not known"><span className="text-cms-muted">They may have typed the address or used a saved link.</span>{opened(0)}</Arrival>
  }];

  /** The link's own tags stay as they were written, so they can be found in the ad account. */
  function link(campaign: VisitCampaign, index: number, label: string, visited: ReactNode): VisitSourceRow {
    const { campaign: name, content, day, medium, term } = campaign;
    const paid = isPaidCampaign(campaign);
    // The usual kinds only repeat what the name says.
    const type = paid || /^(?:email|organic|referral|social)$/i.test(medium ?? "") ? undefined : medium;
    const details = Object.entries({ Type: type, Campaign: name, Ad: content, Keyword: term }).flatMap(([key, value]): [string, string][] => value ? [[key, value]] : []);
    return { key: `ad-${index}`, kind: paid ? "ad" : "link", label, value: <Arrival date={dateOf(day)} details={details} name={campaignName(campaign)}>{visited}</Arrival> };
  }
  const starts = ads.map(({ after = 0 }) => after);
  return [
    ...(starts[0] ? [{ key: "before", kind: "unknown" as const, label: "Before that", value: <Arrival>{opened(0, starts[0])}</Arrival> }] : []),
    ...ads.map((ad, index) => link(ad, index,
      ads.length === 1 ? "Came from" : index === 0 ? "First came from" : index === ads.length - 1 ? "Last came from" : "Then came from", opened(starts[index], starts[index + 1])))
  ];
}
