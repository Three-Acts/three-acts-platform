import { useEffect, useState } from "react";
import { useAuth } from "@three-acts/sdk/auth/react";
import { describeAccountError } from "../cms/errors";
import { WORKSPACES_PATH } from "../cms/workspace-paths";
import { Button } from "../components/atoms";
import { apiFetch } from "../lib/api-client";
import { AuthLayout, LoginLoadingScreen, LoginScreen } from "./login-screen";

const APPROVAL = "/auth/mcp/approval";

/** `website` is where the approval goes, when that isn't an app on this computer. */
type Agent = { name: string; website?: string };

/**
 * Where an agent such as Codex sends the person who connects it to the Source
 * MCP. The address carries the agent's request, and the API checks all of it.
 */
export function ConnectScreen() {
  const { error, isLoading, signIn, status, user } = useAuth();
  if (status === "initializing") return <LoginLoadingScreen />;
  if (!user) return <LoginScreen error={error} isLoading={isLoading} onSignIn={signIn} />;
  return <Approval email={user.email} key={user.id} />;
}

function Approval({ email }: { email: string }) {
  const [request] = useState(() => window.location.search);
  const [agent, setAgent] = useState<Agent>();
  const [busy, setBusy] = useState(false);
  const [answered, setAnswered] = useState<"allowed" | "refused">();
  const [error, setError] = useState("");

  useEffect(() => {
    const loading = new AbortController();
    apiFetch<Agent>(`${APPROVAL}${request}`, { signal: loading.signal }).then(setAgent, (cause: unknown) => {
      if (!loading.signal.aborted) setError(describeAccountError(cause, "Connecting"));
    });
    return () => loading.abort();
  }, [request]);

  async function answer(allow: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { redirect } = await apiFetch<{ redirect: string }>(APPROVAL, {
        method: "POST", body: JSON.stringify({ ...Object.fromEntries(new URLSearchParams(request)), allow })
      });
      setAnswered(allow ? "allowed" : "refused");
      window.location.assign(redirect);
    } catch (cause) {
      setError(describeAccountError(cause, "Connecting"));
    } finally {
      setBusy(false);
    }
  }

  if (!agent && !error) return <LoginLoadingScreen label="Checking the agent…" />;
  return (
    <AuthLayout labelledBy="connect-heading">
      <h2 className="m-0 text-ui-lg font-semibold wrap-anywhere" id="connect-heading">
        {!agent ? "This agent can’t connect" : answered === "allowed" ? `${agent.name} is connected` : answered ? `${agent.name} isn’t connected` : `Connect ${agent.name} to Source?`}
      </h2>
      {agent && !answered && (
        <>
          <p className="mb-6 mt-1.5 text-ui text-cms-muted wrap-anywhere">
            It can do everything that {email} can, until you sign out of Source.
            {agent.website && <> The approval goes to <strong className="font-semibold text-cms-text">{agent.website}</strong>.</>}
          </p>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => void answer(false)} size="md">Cancel</Button>
            <Button className="flex-1" disabled={busy} focusableWhenDisabled onClick={() => void answer(true)} size="md" variant="primary">
              {busy ? "Connecting…" : "Allow"}
            </Button>
          </div>
        </>
      )}
      {answered && <p className="mt-1.5 text-ui text-cms-muted" role="status">You can close this tab.</p>}
      {error && <p className="mb-0 mt-3 text-ui text-cms-danger" role="alert">{error}</p>}
      {!agent && <Button className="mt-4 w-full" onClick={() => window.location.replace(WORKSPACES_PATH)} size="md">Go to your workspaces</Button>}
    </AuthLayout>
  );
}
