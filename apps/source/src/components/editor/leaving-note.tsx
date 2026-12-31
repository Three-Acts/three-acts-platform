import { useEffect, useState } from "react";
import type { UnpublishReview } from "@three-acts/authoring/cms";
import { useOptionalCmsBackend } from "../../cms/backend-context";
import { cn } from "../../lib/class-names";
import { focusRing } from "../atoms";

/** Until when visitors see an item that waits to come off, and where they go after that. `modifiedAt` says when to read it again. */
export function LeavingNote({ collectionId, id, modifiedAt, onChange }: { collectionId: string; id: string; modifiedAt: string | null; onChange?: () => void }) {
  const data = useOptionalCmsBackend()?.data;
  const [review, setReview] = useState<UnpublishReview>();
  useEffect(() => {
    let active = true;
    // Saving other text ends here too, so wait until typing stops. Without an answer the first sentence stands on its own.
    const timer = window.setTimeout(() => {
      void data?.reviewUnpublish(collectionId, [id]).then((next) => { if (active) setReview(next); }, () => {});
    }, review ? 1000 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [collectionId, data, id, modifiedAt]); // eslint-disable-line react-hooks/exhaustive-deps -- an answer is no reason to ask again
  const { chosen, items, targets } = review ?? {};
  const name = chosen && (targets!.find(({ path }) => path === chosen.targetUrl)?.title ?? chosen.targetUrl);
  return (
    <p className="m-0 border-b border-cms-line px-4 py-2 text-cms-text wrap-anywhere">
      Live until the next publish to Production.
      {items?.[0].path ? (
        <>
          {" "}{chosen ? `Then visitors go to ${name} ${chosen.statusCode === "301" ? "for good" : "for now"}.` : "Then visitors see “page not found”."}
          {onChange ? <>{" "}<button className={cn("rounded-cms-sm underline decoration-cms-muted underline-offset-2 hover:decoration-cms-text", focusRing)} onClick={onChange} type="button">Change</button></> : null}
        </>
      ) : null}
    </p>
  );
}
