import { useId, useState, type FormEvent } from "react";
import type { SiteAdministration } from "../../cms/backend-context";
import { useSiteContent } from "../../hooks/use-site-content";
import { deviceTimeZone } from "../../lib/time-zone";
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

/** Where the business is. Every time in a booking is a time there. */
export default function TimeZoneDialog({ content, onChanged, onClose }: Props) {
  const id = useId();
  const toast = useToast();
  const problem = useFailureToast();
  const { failure, reload, value: settings } = useSiteContent(content.forms, "The time zone couldn’t be loaded. Check your connection and try again.");
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const zone = chosen ?? settings?.timeZone ?? deviceTimeZone();
  const [options] = useState(() => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), deviceTimeZone()])].map(zoneOption));
  const listed = options.some(({ value }) => value === zone) ? options : [zoneOption(zone), ...options];

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || busy) return;
    if (zone === settings.timeZone) return onClose();
    setBusy(true);
    try {
      await content.updateForms({ expectedVersion: settings.version, timeZone: zone });
      toast.push({ tone: "success", title: "Saved the time zone", duration: 4000 });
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
      title="Time zone"
    >
      {settings ? (
        <form aria-busy={busy || undefined} className="p-1" id={id} noValidate onSubmit={(event) => void save(event)}>
          <FormField label="Time zone">
            <Select disabled={busy} onValueChange={setChosen} options={listed} size="sm" value={zone} />
          </FormField>
        </form>
      ) : <ContentStatus failure={failure} label="Loading the time zone…" onRetry={reload} />}
    </Modal>
  );
}
