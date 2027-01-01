import { isTimeZone } from "@three-acts/sdk/forms";

/** "New York" for America/New_York, and "UTC". */
export const zoneName = (timeZone: string) => timeZone.split("/").at(-1)!.replaceAll("_", " ");

/** The time zone of the device, which is most likely the business's too. */
export function deviceTimeZone() {
  // Some browsers don't know it and say "Etc/Unknown", which no date can be read in.
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return isTimeZone(timeZone) ? timeZone : "UTC";
}
