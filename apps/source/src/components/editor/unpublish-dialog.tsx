import { useEffect, useId, useRef, useState } from "react";
import type { AwayRedirect, LinkUse, UnpublishReview } from "@three-acts/authoring/cms";
import { useCmsBackend } from "../../cms/backend-context";
import { describeCmsError } from "../../cms/errors";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { Button, focusRing, FormField, Modal, SegmentedControl, SegmentedControlText } from "../atoms";
import { PagePathInput } from "./page-path-input";

type Props = {
  collectionId: string;
  ids: string[];
  title: string;
  /** Says what the title leaves out, such as that only some of a selection is live. */
  note?: string;
  onClose: () => void;
  /** Opens an item that links here. Without it, they are only named. */
  onOpen?: (use: LinkUse) => void;
  onUnpublish: (redirect: AwayRedirect | null) => void;
};

type Choice = "302" | "301" | "none";
const choices: Record<Choice, { label: string; means: string }> = {
  302: { label: "Another page for now", means: "Choose this if it’s coming back. The redirect ends when you publish it again." },
  301: { label: "Another page for good", means: "Choose this if it isn’t coming back. Search engines switch to the new page." },
  none: { label: "Page not found", means: "Nobody is sent on. The old address shows an error." }
};

/** For several pages. */
const means: Record<Choice, string> = {
  302: "Choose this if they’re coming back. The redirects end when you publish them again.",
  301: "Choose this if they aren’t coming back. Search engines switch to the new page.",
  none: "Nobody is sent on. The old addresses show an error."
};

/**
 * Before items come off the website: what still links to them, and where their
 * visitors go. Mount it only while it is asked for, so that it reads afresh.
 */
export function UnpublishDialog({ collectionId, ids, note, onClose, onOpen, onUnpublish, title }: Props) {
  const { data } = useCmsBackend();
  const [review, setReview] = useState<UnpublishReview | null>();
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<Choice>("302");
  const [typed, setTyped] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<{ target: string; message: string; allowed: boolean }>();
  const key = JSON.stringify(ids);
  // Closing it while the redirect is checked calls the whole thing off.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    data.reviewUnpublish(collectionId, JSON.parse(key) as string[]).then(
      (next) => { if (active) setReview(next); },
      () => { if (active) setReview(null); }
    );
    return () => { active = false; };
  }, [attempt, collectionId, data, key]);

  const paths = review?.items.flatMap(({ path }) => path ?? []) ?? [];
  const target = typed ?? review?.redirectTo ?? "";
  // Few enough to name. A single one is in the title.
  const names = review && ids.length > 1 && ids.length <= 5 ? new Intl.ListFormat("en-GB").format(review.items.map(({ title: name }) => name)) : null;
  const shown = problem?.target === target && choice !== "none" ? problem : undefined;

  async function confirm() {
    if (choice === "none" || !paths.length || shown?.allowed) return finish();
    setChecking(true);
    try {
      const { targetFound } = await data.reviewUnpublish(collectionId, ids, { targetUrl: target, statusCode: choice });
      if (!open.current) return;
      if (targetFound !== false) return finish();
      setProblem({ target, message: "No page was found at this address. Visitors may see an error. Choose another, or continue if you’re sure.", allowed: true });
    } catch (error) {
      if (!open.current) return;
      setProblem({ target, message: describeCmsError(error), allowed: false });
    }
    setChecking(false);
  }

  function finish() {
    onUnpublish(choice === "none" || !paths.length ? null : { targetUrl: target.trim(), statusCode: choice });
    onClose();
  }

  return (
    <Modal
      bodyClassName="grid gap-4 p-4"
      className="w-110"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {/* Without the check there is no address to send anyone on from. */}
          {review === null ? <Button onClick={finish}>Queue without checking</Button> : (
            <Button disabled={!review || checking} onClick={() => void confirm()} variant={shown?.allowed ? "normal" : "primary"}>
              {shown?.allowed ? "Queue anyway" : "Queue to unpublish"}
            </Button>
          )}
        </>
      }
      onClose={onClose}
      open
      title={title}
    >
      <p className="m-0 text-cms-text">{note ? `${note} ` : ""}{names ? `${names} stay` : ids.length === 1 ? "It stays" : "They stay"} live until you publish to Production.</p>
      {review === undefined ? <p className="m-0 text-cms-muted" role="status">Checking what links here…</p> : review === null ? (
        <div className="flex items-center justify-between gap-2">
          <p className="m-0 flex gap-2 text-cms-danger" role="alert">
            <WarningCircleIcon aria-hidden="true" className="mt-0.5 shrink-0" size={14} />
            <span>Couldn’t check what links here. If you continue, links to {ids.length === 1 ? "it" : "them"} may end at “page not found”.</span>
          </p>
          <Button className="shrink-0" onClick={() => { setReview(undefined); setAttempt((count) => count + 1); }}>Try again</Button>
        </div>
      ) : (
        <Links collectionId={collectionId} onOpen={onOpen && ((use) => { onClose(); onOpen(use); })} review={review} sentOn={paths.length ? choice !== "none" : undefined} />
      )}
      {paths.length ? (
        <section className="grid gap-3">
          <SectionTitle>{paths.length === 1 ? <>Where visitors of <span className="break-all font-mono">{paths[0]}</span> go</> : `Where visitors of these ${paths.length} pages go`}</SectionTitle>
          <div className="grid justify-items-start gap-1.5">
            <SegmentedControl<Choice> aria-label="What happens to visitors" onValueChange={setChoice} value={choice}>
              {(["302", "301", "none"] as const).map((value) => <SegmentedControlText key={value} value={value}>{choices[value].label}</SegmentedControlText>)}
            </SegmentedControl>
            <p className="m-0 text-cms-muted" role="status">{paths.length === 1 ? choices[choice].means : means[choice]}</p>
          </div>
          {choice === "none" ? null : (
            <FormField description={review?.targets.find(({ path }) => path === target.trim())?.title} descriptionBelow error={shown?.message} label="Send them to">
              <PagePathInput onChange={setTyped} pages={review?.targets ?? []} value={target} />
            </FormField>
          )}
        </section>
      ) : null}
    </Modal>
  );
}

const SectionTitle = ({ children, id }: { children: React.ReactNode; id?: string }) => <h3 className="m-0 text-ui font-medium text-cms-text" id={id}>{children}</h3>;

function Links({ collectionId, onOpen, review: { items, pagesChecked }, sentOn }: {
  collectionId: string;
  onOpen?: (use: LinkUse) => void;
  review: UnpublishReview;
  /** Whether visitors go to another page. Undefined when these items have no page. */
  sentOn?: boolean;
}) {
  const headingId = useId();
  const several = items.length > 1;
  const them = several ? "them" : "it";
  const end = sentOn ? "the page you choose below" : "“page not found”";
  const [all, setAll] = useState(false);
  const uses = new Map<string, { use: LinkUse; to: string[] }>();
  const pages = new Map<string, string>();
  for (const item of items) {
    for (const use of item.links) {
      const key = `${use.collectionId}/${use.id}`;
      const entry = uses.get(key) ?? { use, to: [] };
      uses.set(key, { use: { ...use, fields: [...new Set([...entry.use.fields, ...use.fields])] }, to: [...entry.to, item.title] });
    }
    for (const { path, title } of item.pages) pages.set(path, title);
  }
  const more = items.reduce((total, item) => total + item.pageCount - item.pages.length, 0);
  const onPages = pages.size + more;
  const sources = [uses.size && `${uses.size} ${uses.size === 1 ? "item" : "items"}`, onPages && `${onPages} website ${onPages === 1 ? "page" : "pages"}`, !uses.size && !onPages && "the menu"].filter(Boolean);
  const inMenu = items.filter(({ menu }) => menu);
  const linksTo = (to: string[]) => several ? ` → ${to.join(", ")}` : "";
  // Only the live website knows what its own code links to, and only pages of its code are asked about.
  const unsure = !pagesChecked && collectionId === "page-settings";
  if (!uses.size && !pages.size && !more && !inMenu.length) {
    return <p className="m-0 text-cms-muted">{unsure ? "No item links here. The website’s own pages couldn’t be checked." : "Nothing else links here."}</p>;
  }
  return (
    <section aria-labelledby={headingId} className="grid gap-2">
      <div className="grid gap-0.5">
        <SectionTitle id={headingId}>Still linked from {sources.join(" and ")}</SectionTitle>
        <p className="m-0 text-cms-muted">
          {[
            sentOn !== undefined && `Links to ${them} will lead to ${end}.`,
            collectionId !== "page-settings" && uses.size && `Where ${several ? "they’re" : "it’s"} shown, ${several ? "they disappear" : "it disappears"}.`
          ].filter(Boolean).join(" ")}
        </p>
        {/* Says which of them need a look, and which nothing links to. */}
        {several && items.length <= 5 ? <p className="m-0 text-cms-muted">{items.map((item) => `${item.title} ${item.links.length + item.pageCount}`).join(" · ")}</p> : null}
      </div>
      {uses.size ? <ul className={cn("m-0 grid list-none gap-2 p-0", all && "max-h-64 overflow-y-auto")}>
        {[...uses.values()].slice(0, all ? undefined : 5).map(({ use, to }) => (
          <li className="grid" key={`${use.collectionId}/${use.id}`}>
            {onOpen && !settings.has(use.collectionId) ? (
              <button className={cn("justify-self-start rounded-cms-sm text-left text-cms-text underline decoration-cms-muted underline-offset-2 wrap-anywhere hover:decoration-cms-text", focusRing)} onClick={() => onOpen(use)} type="button">{use.title}</button>
            ) : <span className="wrap-anywhere">{use.title}</span>}
            <span className="text-cms-muted wrap-anywhere">{use.collectionLabel} · {use.fields.join(", ")}{linksTo(to)}</span>
          </li>
        ))}
      </ul> : null}
      {uses.size > 5 && !all ? <Button className="justify-self-start" onClick={() => setAll(true)}>Show all {uses.size}</Button> : null}
      {pages.size || more ? (
        <div className="grid">
          <span className="wrap-anywhere">{new Intl.ListFormat("en-GB").format([...[...pages].map(([path, title]) => title || path), ...(more ? [`${more} more`] : [])])}</span>
          <span className="text-cms-muted">Website pages · Only a developer can change these links</span>
        </div>
      ) : null}
      {inMenu.length ? <p className="m-0 text-cms-muted">The menu drops {inMenu.length === 1 ? "it" : "them"} automatically.</p> : null}
      {unsure ? <p className="m-0 text-cms-muted">The website’s own pages couldn’t be checked.</p> : null}
    </section>
  );
}

/** These open in Settings, not as an item in a list. */
const settings = new Set(["page-settings", "redirect-rules"]);

