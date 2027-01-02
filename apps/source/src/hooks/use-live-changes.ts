import { useEffect, useEffectEvent } from "react";
import { isEditorLocked } from "../auth/editor-lock";
import { useCmsBackend } from "../cms/backend-context";
import { watchVersion } from "../lib/watch-version";

/**
 * Calls `refresh` soon after anyone saves something in the collection: this person in another tab, a colleague or an agent.
 * It returns false when it can't take the change in yet. Without a collection, or on the sample data, nothing is watched.
 */
export function useLiveChanges(collectionId: string | undefined, refresh: () => Promise<boolean>) {
  const { data } = useCmsBackend();
  const onChange = useEffectEvent(refresh);

  useEffect(() => {
    if (!collectionId || !data.collectionVersion) return;
    const watch = watchVersion({
      read: () => data.collectionVersion!(collectionId),
      refresh: () => onChange(),
      isPaused: () => document.visibilityState === "hidden" || isEditorLocked()
    });
    const onVisible = () => { if (document.visibilityState === "visible") watch.wake(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", watch.wake);
    window.addEventListener("online", watch.wake);
    window.addEventListener("pointerdown", watch.touch);
    window.addEventListener("keydown", watch.touch);
    return () => {
      watch.stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", watch.wake);
      window.removeEventListener("online", watch.wake);
      window.removeEventListener("pointerdown", watch.touch);
      window.removeEventListener("keydown", watch.touch);
    };
  }, [collectionId, data]);
}
