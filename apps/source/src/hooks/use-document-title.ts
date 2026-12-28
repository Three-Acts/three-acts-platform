import { useEffect } from "react";

const APP = "Three Acts Source";

/**
 * Names the browser tab after what's open, the most specific part first, so that tabs, bookmarks and
 * screen readers can tell them apart. A site named like its workspace is said once.
 */
export function useDocumentTitle(...parts: Array<string | undefined>) {
  const title = [...parts, APP].filter((part, index, all) => part && part !== all[index - 1]).join(" · ");
  useEffect(() => {
    document.title = title;
    return () => { document.title = APP; };
  }, [title]);
}
