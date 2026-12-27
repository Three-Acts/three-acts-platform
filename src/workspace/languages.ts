import type { CmsDataAdapter } from "../cms/types";
import { siteLanguages } from "../lib/languages";
import type { Store } from "./store";
import type { WorkspaceState } from "./state";

export type LanguagesActions = {
  /** Reads the site's languages from its saved settings, so a new one can be written before it's published. */
  load: () => Promise<void>;
  /** Shows and edits everything in another of the site's languages. Empty for the original. */
  select: (language: string) => void;
};

/** The language chosen on each site is kept for the browser tab, so a reload stays in it. */
export function createLanguages(store: Store<WorkspaceState>, data: CmsDataAdapter, siteKey = "default"): LanguagesActions {
  const storageKey = `three-acts:cms-language:v1:${siteKey}`;
  const storage = () => { try { return globalThis.sessionStorage as Storage | undefined; } catch { return undefined; } };
  const set = (patch: Partial<WorkspaceState["languages"]>) => store.set((state) => ({ ...state, languages: { ...state.languages, ...patch } }));
  let request = 0;

  return {
    async load() {
      const collection = store.get().collections.items.find(({ settingsView }) => settingsView === "site");
      if (!collection) return;
      const attempt = ++request;
      try {
        const { records } = await data.listRecords(collection.id, { limit: 1 });
        if (attempt !== request) return;
        const languages = siteLanguages(records[0]?.values);
        const { current, status } = store.get().languages;
        const wanted = status === "ready" ? current : current || storage()?.getItem(storageKey) || "";
        set({ ...languages, current: languages.others.includes(wanted) ? wanted : "", status: "ready" });
      } catch {
        // The original stays editable. The switcher offers to try again.
        if (attempt === request) set({ status: "failed" });
      }
    },

    select(language) {
      const { current, others } = store.get().languages;
      if (language === current || (language && !others.includes(language))) return;
      try { storage()?.setItem(storageKey, language); } catch { /* Not remembered after a reload. */ }
      set({ current: language });
    }
  };
}
