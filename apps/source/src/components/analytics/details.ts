import type { AnalyticsBreakdownId, RowFilter } from "@three-acts/sdk/analytics";

/** The reports whose rows open beside the list, with the numbers and lists each shows. */
export const DETAILS = {
  submissions: { about: "form", noun: "form", figures: ["submissions", "provider", "starts", "completed"], lists: ["form-pages", "form-sources", "form-countries", "form-devices"] },
  landing: { about: "landing", noun: "landing page", figures: ["sessions", "submissions", "submissionRate"], lists: ["landing-sources", "landing-pages", "landing-forms", "landing-countries"] }
} as const satisfies Record<string, { about: RowFilter; noun: string; figures: string[]; lists: AnalyticsBreakdownId[] }>;
export type DetailedReport = keyof typeof DETAILS;
export const hasDetail = (report: string): report is DetailedReport => Object.hasOwn(DETAILS, report);
