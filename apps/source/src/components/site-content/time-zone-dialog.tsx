import { WarningIcon } from "@phosphor-icons/react";
import { useId, useState, type FormEvent } from "react";
import type { SiteAdministration } from "../../cms/backend-context";
import { fromSiteTime, toSiteTime } from "@three-acts/authoring/cms";
import { useSiteContent } from "../../hooks/use-site-content";
import { deviceTimeZone, zoneName } from "../../lib/time-zone";
import { Button, FormField, Modal, Select, useToast } from "../atoms";
import { contentFailure } from "./content-errors";
import { ContentStatus } from "./content-status";
import { useFailureToast } from "./use-failure-toast";

/** "Africa / Johannesburg (GMT+2)" */
function zoneOption(zone: string) {
  const offset = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts().find(({ type }) => type === "timeZoneName")?.value;
  return { label: `${zone.replaceAll("_", " ").replaceAll("/", " / ")}${offset ? ` (${offset})` : ""}`, value: zone };
}

type Props = {
  content: SiteAdministration["content"];
  onChanged: () => void;
  onClose: () => void;
};

/** Where the business is. Every date in its content, on its website and in its bookings is on this clock. */
export default function TimeZoneDialog({ content, onChanged, onClose }: Props) {
  const id = useId();
  const toast = useToast();
  const problem = useFailureToast();
  const { failure, reload, value: settings } = useSiteContent(content.forms, "The time zone couldn’t be loaded. Check your connection and try again.");
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const saved = settings?.timeZone ?? "UTC";
  const zone = chosen ?? saved;
  const [options] = useState(() => [...new Set([deviceTimeZone(), "UTC", ...Intl.supportedValuesOf("timeZone")])].map(zoneOption));
  const listed = options.some(({ value }) => value === zone) ? options : [zoneOption(zone), ...options];

  // The same moment on both clocks: what somebody typed as 09:00 today.
  const typed = `${toSiteTime(new Date().toISOString(), saved).slice(0, 10)}T09:00`;
  const becomes = toSiteTime(fromSiteTime(typed, saved), zone);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || busy) return;
    if (zone === settings.timeZone) return onClose();
    setBusy(true);
    try {
      await content.updateForms({ expectedVersion: settings.version, timeZone: zone });
      toast.push({ tone: "success", title: "Time zone saved", description: "Publish the website to show its dates in this time zone.", duration: 6000 });
      onChanged();
      onClose();
    } catch (error) {
      setBusy(false);
      problem.show("Couldn’t save the time zone", contentFailure(error, "Your change is still here. Check your connection and try again."), {
        title: "Someone else changed the forms",
        load: () => { setChosen(undefined); reload(); }
      });
    }
  }

  return (
    <Modal
      className="w-110"
      footer={<>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !settings} form={id} type="submit" variant="primary">{busy ? "Saving…" : "Save changes"}</Button>
      </>}
      onClose={() => { if (!busy) onClose(); }}
      open
      title="Change time zone"
    >
      {settings ? (
        <form aria-busy={busy || undefined} className="p-1" id={id} noValidate onSubmit={(event) => void save(event)}>
          <FormField description="Dates you enter appear on the website in this time zone. Bookings use it too." label="Time zone">
            <Select compactPopup disabled={busy} onValueChange={setChosen} options={listed} size="sm" value={zone} />
          </FormField>
          {becomes === typed ? null : (
            <p className="m-0 mt-3 flex items-start gap-2 text-ui text-cms-text" role="status">
              <WarningIcon aria-hidden="true" className="mt-0.5 shrink-0 text-cms-draft" size={13} />
              Dates already entered will show in {zoneName(zone)} time: 09:00 becomes {becomes.slice(11)}. Check the important ones before you publish.
            </p>
          )}
        </form>
      ) : <ContentStatus failure={failure} label="Loading the time zone…" onRetry={reload} />}
    </Modal>
  );
}
