import type { VisitSource } from "@three-acts/sdk/analytics";
import type { CmsRecord } from "./types";

const day = (record: CmsRecord, before: number) => new Date(Date.parse(record.createdAt) - before * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const longVisit = [
  "/journal/cooking-with-fire", "/journal", "/journal/a-table-for-twelve", "/shop", "/shop/fynbos-salt", "/shop/honey", "/shop", "/about", "/team", "/about", "/menu", "/menu/wine",
  "/gallery", "/reviews", "/visit", "/visit/private-dinners", "/visit/parking", "/faq"
];

/** The visits a website could have sent, in turn. Most records come with one, and some never do. */
const visits: ((record: CmsRecord, end: string) => VisitSource | null)[] = [
  (record, end) => ({
    ads: [
      { source: "facebook", medium: "paid", campaign: "summer-sale", content: "video-kitchen", day: day(record, 12) },
      { source: "instagram", medium: "social", campaign: "behind-the-fire", after: 3, day: day(record, 5) },
      { source: "google", medium: "cpc", campaign: "brand-search", term: "fynbos dinner", after: 4, day: day(record, 0) }
    ],
    pages: ["/menu", "/", "/about", "/gallery", "/journal/cooking-with-fire", end]
  }),
  (record, end) => ({ ads: [], referrer: "google.com", day: day(record, 2), pages: ["/journal/cooking-with-fire", end] }),
  (record, end) => ({
    ads: [{ source: "newsletter", medium: "email", campaign: "december-news", day: day(record, 0) }],
    pages: ["/journal/december", ...longVisit, end], skipped: 4
  }),
  () => null,
  (record, end) => ({ ads: [], day: day(record, 0), pages: ["/", end] })
];

/** Gives the samples what brought each of them. Their visits end on the page they were sent from. */
export function addSampleVisitSources(records: CmsRecord[], end: string): void {
  for (const [index, record] of records.entries()) {
    const visit = visits[index % visits.length](record, end);
    if (visit) record.values.visitSource = JSON.stringify(visit);
  }
}
