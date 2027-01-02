import { useEffect, useState } from "react";
import { GoogleLogoIcon } from "@phosphor-icons/react";
import { askGoogle, giveAccess, googleProperties, loadGoogle, type GoogleProperty } from "../../lib/google-access";
import { Button, FormField, Select } from "../atoms";
import { useActionToasts } from "../dashboard/action-toasts";

const SIGN_IN_FAILED = "Couldn’t connect with Google";
const ACCESS_FAILED = "Couldn’t give Source access";

type GoogleConnectProps = {
  /** Source's own Google account, which reads the reports. */
  account: string;
  clientId: string;
  /** Saves the property once Source has access to it. */
  onConnect: (property: GoogleProperty) => Promise<void>;
};

/** Signs in to Google once, to choose the property and give Source access to it. */
export function GoogleConnect({ account, clientId, onConnect }: GoogleConnectProps) {
  const { failed, settled, toast } = useActionToasts();
  const [found, setFound] = useState<{ token: string; properties: GoogleProperty[] }>();
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  // A failure is reported when the button is pressed, which tries again.
  useEffect(() => void loadGoogle().catch(() => undefined), []);

  async function start() {
    setBusy(true);
    try {
      const token = await askGoogle(clientId);
      if (!token) return;
      const properties = await googleProperties(token);
      settled(SIGN_IN_FAILED);
      if (!properties.length) return void toast.push({ tone: "info", title: "This Google account has no Analytics properties", duration: 5000 });
      setChosen(properties.length === 1 ? properties[0].id : "");
      setFound({ token, properties });
    } catch (reason) {
      failed(SIGN_IN_FAILED, reason, () => void start());
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    const property = found?.properties.find(({ id }) => id === chosen);
    if (!found || !property) return;
    setBusy(true);
    try {
      await giveAccess(found.token, chosen, account);
      settled(ACCESS_FAILED);
      await onConnect(property);
      setFound(undefined);
    } catch (reason) {
      failed(ACCESS_FAILED, reason, () => void connect());
      // The permission lasts an hour, and another account may be the Administrator.
      if ([401, 403].includes((reason as { status?: number }).status ?? 0)) setFound(undefined);
    } finally {
      setBusy(false);
    }
  }

  if (!found) {
    return (
      <div className="mb-4 grid justify-items-start gap-2">
        <Button disabled={busy} onClick={() => void start()}><GoogleLogoIcon aria-hidden="true" size={13} weight="bold" />{busy ? "Connecting…" : "Connect with Google"}</Button>
        <p className="m-0 text-ui text-cms-subtle">Sign in as an Administrator of the website’s property. Or do it by hand:</p>
      </div>
    );
  }
  return (
    <FormField label="Property">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Select
            className="w-full"
            disabled={busy}
            onValueChange={setChosen}
            options={[
              ...(chosen ? [] : [{ value: "", label: "Choose a property", placeholder: true }]),
              ...found.properties.map(({ account: group, id, name }) => ({ value: id, label: name, description: id, group }))
            ]}
            value={chosen}
          />
        </div>
        <Button size="md" disabled={busy || !chosen} onClick={() => void connect()}>{busy ? "Connecting…" : "Connect"}</Button>
        <Button size="md" disabled={busy} onClick={() => setFound(undefined)}>Cancel</Button>
      </div>
    </FormField>
  );
}
