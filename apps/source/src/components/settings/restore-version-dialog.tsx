import { useEffect, useState } from "react";
import { CaretRightIcon } from "@phosphor-icons/react";
import type { RestoreEntry, RestorePlan } from "../../cms/types";
import type { PublishedVersion } from "../../cms/site-history";
import { refusalMessage } from "../dashboard/action-toasts";
import { versionDay } from "../../lib/published-versions";
import { Button, Checkbox, Modal } from "../atoms";

const keyOf = ({ collectionId, id }: RestoreEntry) => `${collectionId}/${id}`;
const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;

/** Before the site goes back to a version: what the next publish will change, and what else could come back. */
export function RestoreVersionDialog({ loadPlan, onClose, onRestore, version }: {
  loadPlan: () => Promise<RestorePlan>;
  onClose: () => void;
  onRestore: (bringBack: RestoreEntry[]) => void;
  version: PublishedVersion;
}) {
  const [plan, setPlan] = useState<RestorePlan>();
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let active = true;
    loadPlan().then(
      (next) => { if (active) setPlan(next); },
      (error: unknown) => { if (active) setFailure(refusalMessage(error) ?? "Couldn’t check what would change."); }
    );
    return () => { active = false; };
  }, [attempt, loadPlan]);

  const changes = plan ? plan.changing.length + plan.leaving.length + back.size : 0;
  return (
    <Modal
      bodyClassName="grid gap-4 p-4"
      className="w-110"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button disabled={!changes} onClick={() => { onRestore(plan!.missing.filter((item) => back.has(keyOf(item)))); onClose(); }} variant="primary">Restore</Button>
        </>
      }
      onClose={onClose}
      open
      title={`Restore the version of ${versionDay(version.publishedAt)}`}
    >
      <p className="m-0 text-cms-text">This changes the CMS now. The live website changes at the next publish to Production. Anything that isn’t listed here stays as it is.</p>
      {failure ? (
        <div className="flex items-center justify-between gap-2">
          <p className="m-0 text-cms-text" role="alert">{failure}</p>
          <Button onClick={() => { setFailure(undefined); setAttempt((count) => count + 1); }}>Try again</Button>
        </div>
      ) : !plan ? <p className="m-0 text-cms-muted" role="status">Checking what changes…</p> : (
        <>
          <Entries entries={plan.changing} title={`${items(plan.changing.length)} ${plan.changing.length === 1 ? "goes" : "go"} back to this version`} note={plan.changing.length === 1 ? "Later edits to it are replaced. Its version history keeps them." : "Later edits to them are replaced. Their version histories keep them."} />
          <Entries entries={plan.leaving} title={`${items(plan.leaving.length)} ${plan.leaving.length === 1 ? "comes" : "come"} off the website`} note={plan.leaving.length === 1 ? "It wasn’t online in this version. It stays in the CMS." : "They weren’t online in this version. They stay in the CMS."} />
          {plan.missing.length ? (
            <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="mb-2 p-0 text-ui font-medium text-cms-text">{plan.missing.length === 1 ? "Bring this back too?" : "Bring these back too?"}</legend>
              <p className="m-0 -mt-2 text-cms-muted">Tick what should be on the website again at that publish.</p>
              <ul className="m-0 grid max-h-40 list-none gap-2 overflow-y-auto p-0">
                {plan.missing.map((item) => (
                  <li key={keyOf(item)}>
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <Checkbox
                        ariaLabel={`Bring back ${item.title}`}
                        checked={back.has(keyOf(item))}
                        onChange={(checked) => setBack((current) => {
                          const next = new Set(current);
                          if (checked) next.add(keyOf(item));
                          else next.delete(keyOf(item));
                          return next;
                        })}
                      />
                      <span className="grid min-w-0">
                        <span className="wrap-anywhere">{item.title}</span>
                        <span className="text-cms-muted">{item.collectionLabel} · {item.was === "deleted" ? "Deleted after this version" : "Unpublished after this version"}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : null}
          {!changes && !plan.missing.length ? <p className="m-0 text-cms-text">Your content already matches this version.</p> : null}
        </>
      )}
    </Modal>
  );
}

function Entries({ entries, note, title }: { entries: RestoreEntry[]; note?: string; title: string }) {
  if (!entries.length) return null;
  return (
    <details className="group" open={entries.length <= 5}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-ui font-medium text-cms-text [&::-webkit-details-marker]:hidden">
        <CaretRightIcon aria-hidden="true" className="shrink-0 text-cms-subtle group-open:rotate-90" size={12} />
        {title}
      </summary>
      {note ? <p className="m-0 mt-0.5 pl-4.5 text-cms-muted">{note}</p> : null}
      <ul className="m-0 mt-2 grid max-h-40 list-none gap-1 overflow-y-auto p-0 pl-4.5">
        {entries.map((entry) => (
          <li className="wrap-anywhere" key={keyOf(entry)}>{entry.title} <span className="text-cms-muted">· {entry.collectionLabel}</span></li>
        ))}
      </ul>
    </details>
  );
}
