import { toSiteTime } from "@three-acts/authoring/cms";

/** "New York" for America/New_York, and "UTC". */
export const zoneName = (timeZone: string) => timeZone.split("/").at(-1)!.replaceAll("_", " ");

/** What to say beside a date on the website's clock, when the reader's own shows another time. */
export function zoneNote(timeZone: string, iso: string): string {
  const at = Number.isNaN(Date.parse(iso)) ? new Date().toISOString() : iso;
  return toSiteTime(at, timeZone) === toSiteTime(at, deviceTimeZone()) ? "" : `This is in the website’s time zone, ${zoneName(timeZone)}.`;
}

/** The time zone of the device, which is most likely the business's too. */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
