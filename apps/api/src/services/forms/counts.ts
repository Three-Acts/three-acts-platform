import { findRecords } from "../cms/service.js";
import { siteFeatures } from "../features.js";
import { sharedCms } from "../workspaces.js";
import { sharedSubmissions, type SubmissionCount } from "./shared-submissions.js";

/** A calendar day where the reports are read. Throws for a zone that doesn't exist. */
export function dayIn(zone: string): (time: string) => string {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (time) => format.format(new Date(time));
}

/**
 * How many submissions the website received on each day, by form, spam and what the website said about its recording.
 * Nothing when the website has no forms or they can't be counted, so a report can say that instead of showing zero.
 */
export async function countSubmissions(from: string, to: string, zone: string): Promise<SubmissionCount[] | undefined> {
  if (!siteFeatures().includes("forms")) return undefined;
  try {
    if (sharedCms()) return await sharedSubmissions.tally(from, to, zone);
    const dayOf = dayIn(zone);
    const counts = new Map<string, SubmissionCount>();
    for (const { createdAt, values } of await findRecords("form-submissions", () => true)) {
      const day = dayOf(String(values.submittedAt || createdAt));
      const form = String(values.form ?? "");
      if (day < from || day > to) continue;
      const key = `${day} ${form}`;
      counts.set(key, { day, form, spam: false, analytics: "", count: (counts.get(key)?.count ?? 0) + 1 });
    }
    return [...counts.values()];
  } catch (error) {
    // A refusal is about the reader. Anything else shouldn't take Google's figures down with it.
    const { code, name = "unknown", status = 500 } = error as { code?: string; name?: string; status?: number };
    if (status < 500) throw error;
    console.error(`[analytics] Submissions couldn't be counted: ${code ?? name}.`);
    return undefined;
  }
}
