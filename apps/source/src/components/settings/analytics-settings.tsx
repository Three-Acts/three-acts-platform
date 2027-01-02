import { useEffect, useState, type FormEvent } from "react";
import { CopyIcon } from "@phosphor-icons/react";
import { ANALYTICS_EVENTS } from "@three-acts/sdk/analytics";
import type { SiteConfig } from "../../cms/site-config";
import { useCmsConnection } from "../../cms/backend-context";
import { copyText } from "../../lib/copy-text";
import { BareIconButton, Button, FormField, Input, Skeleton, Tooltip } from "../atoms";
import { KEPT_COPY, useActionToasts } from "../dashboard/action-toasts";
import { EditorSection } from "../editor";
import { configFieldErrors, isConfigChanged } from "./site-config-text";
import { GoogleConnect } from "./google-connect";
import { useSiteConfig } from "./use-site-config";

/** The events every website records, so nobody has to set any up. */
export function RecordedEvents() {
  return (
    <EditorSection title="What’s recorded">
      <p className="m-0 mb-3 text-ui text-cms-muted">Every website records these. There’s nothing to set up.</p>
      <dl className="m-0 grid gap-2 text-ui">
        {ANALYTICS_EVENTS.map(({ label, name, when }) => (
          <div className="grid grid-cols-[11.5rem_minmax(0,1fr)] gap-3" key={name}>
            <dt className="text-cms-text">{label}</dt>
            <dd className="m-0 text-cms-muted">{when}</dd>
          </div>
        ))}
      </dl>
    </EditorSection>
  );
}

/** Where the Analytics area reads its reports. Only the agency sets it, and it applies without a publish. */
export function ReportConnection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { config, failed, load, save } = useSiteConfig();
  return (
    <EditorSection title="Reports in Source">
      {config ? <ConnectionForm config={config} load={load} onDirtyChange={onDirtyChange} save={save} />
        : failed ? <p className="m-0 flex items-center gap-2 text-ui text-cms-muted" role="alert">This couldn’t be loaded. <Button onClick={load}>Try again</Button></p>
        : <Skeleton className="h-15 w-full" />}
    </EditorSection>
  );
}

const PROPERTY_ERROR = "analytics.propertyId";
/** What the property is called in Google Analytics, or nothing while that isn't known: its number is enough to go on. */
function usePropertyName(propertyId: string) {
  const { analytics } = useCmsConnection().backend;
  const [known, setKnown] = useState<{ id: string; name: string }>();
  const name = known?.id === propertyId ? known.name : undefined;
  useEffect(() => {
    if (!propertyId || name !== undefined || !analytics) return;
    const controller = new AbortController();
    analytics.property(controller.signal).then((property) => { if (!controller.signal.aborted) setKnown(property); }, () => undefined);
    return () => controller.abort();
  }, [analytics, name, propertyId]);
  return [name, setKnown] as const;
}

const FAILED = "Couldn’t save the reports connection";

type ConnectionFormProps = { config: SiteConfig; onDirtyChange: (dirty: boolean) => void } & Pick<ReturnType<typeof useSiteConfig>, "load" | "save">;

function ConnectionForm({ config, load, onDirtyChange, save }: ConnectionFormProps) {
  const { analytics, analyticsAccount: account, googleClientId, source } = config;
  const { failed, toast } = useActionToasts();
  const stored = source.analytics === "stored" ? analytics?.propertyId ?? "" : "";
  const [draft, setDraft] = useState(stored);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState(false);
  const [name, setKnown] = usePropertyName(stored);
  const propertyId = draft.trim();
  const dirty = propertyId !== stored;
  // It has a button of its own, so leaving with an ID that isn't connected yet asks first.
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  if (!account) return <p className="m-0 text-ui text-cms-muted">Reports aren’t set up on this platform yet. Whoever runs it adds a Google service account first.</p>;

  /** Saves one property, or none. */
  async function store(next: string) {
    if (saving) return;
    setSaving(true);
    try {
      await save({ analytics: next ? { propertyId: next } : null });
      setSaving(false);
      setDraft(next);
      setError(undefined);
      setChanging(false);
      toast.push({ tone: "success", title: next ? "Reports connected" : "Reports disconnected", duration: 5000 });
    } catch (reason) {
      setSaving(false);
      const refused = configFieldErrors(reason, [PROPERTY_ERROR])?.[PROPERTY_ERROR];
      if (refused) return setError(refused);
      if (!isConfigChanged(reason)) return failed(FAILED, reason, () => void store(next), KEPT_COPY);
      load();
      toast.push({ tone: "info", title: "Not saved — changed elsewhere", description: "These are the latest settings. Make your change again." });
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (dirty) void store(propertyId);
  }

  if (stored && !changing) {
    return (
      <FormField label="Connected property">
        <div className="flex gap-2">
          <Input readOnly value={name ? `${name} (${stored})` : stored} />
          <Button disabled={saving} onClick={() => setChanging(true)}>Change</Button>
          <Button disabled={saving} onClick={() => void store("")}>{saving ? "Saving…" : "Disconnect"}</Button>
        </div>
      </FormField>
    );
  }

  function cancel() {
    setDraft(stored);
    setError(undefined);
    setChanging(false);
  }

  return (
    <form aria-label="Reports in Source" noValidate onSubmit={submit}>
      {googleClientId ? <GoogleConnect account={account} clientId={googleClientId} onConnect={(property) => {
        setKnown(property);
        return store(property.id);
      }} /> : null}
      <FormField description="In Google Analytics, give this address the Editor role for the website’s property." label="1. Give access">
        <Input
          className="font-mono"
          readOnly
          trailing={
            <Tooltip content="Copy the address">
              <BareIconButton
                aria-label="Copy the address"
                onClick={() => void copyText(account).then((copied) => toast.push(copied
                  ? { tone: "success", title: "Address copied", duration: 2500 }
                  : { tone: "error", title: "Couldn’t copy the address", description: "Select it and copy it yourself." }))}
              >
                <CopyIcon aria-hidden="true" size={13} />
              </BareIconButton>
            </Tooltip>
          }
          value={account}
        />
      </FormField>
      <FormField description="Under Admin, Property details. It’s a number, not the Measurement ID." error={error} label="2. Enter the property ID">
        <div className="flex gap-2">
          <Input
            autoComplete="off" inputMode="numeric" invalid={Boolean(error)} mono
            onValueChange={(value) => { setDraft(value); setError(undefined); }}
            placeholder={stored ? undefined : analytics?.propertyId ?? "412345678"}
            value={draft}
          />
          <Button disabled={saving || !dirty} type="submit">{saving ? "Saving…" : !stored ? "Connect" : propertyId ? "Save" : "Disconnect"}</Button>
          {stored ? <Button disabled={saving} onClick={cancel}>Cancel</Button> : null}
        </div>
      </FormField>
      {source.analytics === "environment" ? <p className="m-0 text-ui text-cms-subtle">Connected to property {analytics?.propertyId} by the platform. Enter another one to replace it.</p> : null}
    </form>
  );
}
