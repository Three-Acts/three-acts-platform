import { useCallback, useEffect, useState } from "react";
import { useCmsConnection } from "../../cms/backend-context";
import type { SiteConfig } from "../../cms/site-config";
import type { ConfigChanges } from "./use-config-form";

type Loaded = { status: "loading" | "failed" } | { status: "ready"; config: SiteConfig };

/** Settings that belong to the site itself. A save sends the version it was made from, so nobody's change is lost. */
export function useSiteConfig() {
  const { agency, site, workspace } = useCmsConnection();
  const key = workspace?.key ?? "";
  const slug = site?.slug ?? "";
  const [state, setState] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    agency?.siteConfig(key, slug, controller.signal).then(
      (config) => { if (!controller.signal.aborted) setState({ status: "ready", config }); },
      () => { if (!controller.signal.aborted) setState({ status: "failed" }); }
    );
    return () => controller.abort();
  }, [agency, attempt, key, slug]);

  const load = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((count) => count + 1);
  }, []);

  const config = state.status === "ready" ? state.config : undefined;
  async function save(changes: ConfigChanges) {
    if (!agency || !config) throw new Error("The settings aren’t loaded yet.");
    const saved = await agency.updateSiteConfig(key, slug, { expectedVersion: config.version, ...changes });
    setState({ status: "ready", config: saved });
    return saved;
  }
  return { config, failed: state.status === "failed", load, save };
}
