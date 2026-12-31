/** "New York" for America/New_York, and "UTC". */
export const zoneName = (timeZone: string) => timeZone.split("/").at(-1)!.replaceAll("_", " ");

/** The time zone of the device, which is most likely the business's too. */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
