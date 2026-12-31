import { useEffect, useState } from "react";
import type { UnpublishReview } from "@three-acts/authoring/cms";
import { useOptionalCmsBackend } from "../../cms/backend-context";
import { cn } from "../../lib/class-names";
import { focusRing } from "../atoms";

/** Until when visitors see an item that waits to come off, and where they go after that. Mount it anew when the item changes. */
export function LeavingNote({ collectionId, id, onChange }: { collectionId: string; id: string; onChange?: () => void }) {
  const data = useOptionalCmsBackend()?.data;
  const [review, setReview] = useState<UnpublishReview>();
  useEffect(() => {
    let active = true;
    // Without an answer the first sentence stands on its own.
    void data?.reviewUnpublish(collectionId, [id]).then((next) => { if (active) setReview(next); }, () => {});
    return () => { active = false; };
  }, [collectionId, data, id]);
  const { chosen, items, targets } = review ?? {};
  const name = chosen && (targets!.find(({ path }) => path === chosen.targetUrl)?.title ?? chosen.targetUrl);
  return (
    <p className="m-0 border-b border-cms-line px-4 py-2 text-cms-text wrap-anywhere">
      Live until you publish to Production.
      {items?.[0].path ? (
        <>
          {" "}{chosen ? `Then visitors go to ${name} ${chosen.statusCode === "301" ? "for good" : "for now"}.` : "Then visitors see “page not found”."}
          {onChange ? <>{" "}<button className={cn("rounded-cms-sm underline decoration-cms-muted underline-offset-2 hover:decoration-cms-text", focusRing)} onClick={onChange} type="button">Change</button></> : null}
        </>
      ) : null}
    </p>
  );
}
