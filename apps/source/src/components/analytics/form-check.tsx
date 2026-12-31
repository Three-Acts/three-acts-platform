import { useRef, useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { ArrowRightIcon, InfoIcon, WarningIcon } from "@phosphor-icons/react";
import { ANALYTICS_REPORTS, MISSED_REASONS, missedBy, type AnalyticsReport, type FormCheck, type MissedReason, type ReportRow } from "@three-acts/sdk/analytics";
import { cn } from "../../lib/class-names";
import { SPAM } from "../../lib/form-submission";
import { Button, focusRing, PopoverPopup } from "../atoms";
import { SinceBefore } from "./figure";
import { formatNumber } from "./report-values";

const number = (value: number) => formatNumber(value, "number");
const plural = (count: number, one: string) => count === 1 ? one : `${one}s`;

/** The reasons that apply, most first. What nobody knows goes last. */
const reasonsOf = ({ missed }: FormCheck) => (Object.entries(missed) as Array<[MissedReason, number]>)
  .sort(([left, one], [right, other]) => Number(left === "unknown") - Number(right === "unknown") || other - one);

/**
 * Beside the number of submissions: what it leaves out and what the provider missed, with the way to every reason.
 * A warning only when the two counts differ. It opens on hover, focus and touch, and stays open for its button.
 * It hangs under the whole tile, so the number it explains stays in sight.
 */
export function SubmissionsHint({ className, filtered, forms, onReasons }: { className?: string; filtered: boolean; forms: AnalyticsReport["forms"]; onReasons: () => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const check = forms?.total;
  const missed = check ? missedBy(check) : 0;
  const differs = check !== undefined && missed + check.spam + check.extra > 0;
  if (check && !differs) return null;
  const Shown = differs ? WarningIcon : InfoIcon;
  const total = check ? `${number(check.submissions)} ${plural(check.submissions, "submission")}` : "";
  const title = !check ? "Only what Google Analytics counted" : missed ? `Google Analytics missed ${number(missed)} of these ${number(check.submissions)}` : `${total} reached you`;
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Popover.Trigger
        aria-label={differs ? "Why this differs from Google Analytics" : "What this number counts"}
        className={cn("grid size-6 place-items-center rounded-cms-sm transition-colors hover:bg-cms-raised aria-expanded:bg-cms-raised", differs ? "text-cms-draft" : "text-cms-subtle", focusRing, className)}
        closeDelay={150}
        delay={60}
        openOnHover
        ref={trigger}
      >
        <Shown aria-hidden="true" size={14} weight={differs ? "fill" : "regular"} />
      </Popover.Trigger>
      <PopoverPopup align="end" anchor={() => trigger.current?.closest("[data-tile]") ?? null} className="w-80" collisionPadding={8}>
        <div className="grid gap-2 p-3">
          <Popover.Title className="m-0 text-ui-lg font-semibold">{title}</Popover.Title>
          {!check ? <p className="m-0 leading-5 text-cms-muted">{filtered ? "With a filter on, this leaves out anyone who wasn’t tracked. A form doesn’t say which page, country or device it came from." : "The website’s own count isn’t available, so this leaves out anyone who wasn’t tracked."}</p> : (
            <>
              {missed ? <p className="m-0 text-cms-text">All {total} reached you.</p> : null}
              {check.extra ? <p className="m-0 leading-5 text-cms-muted">{number(check.extra)} {check.extra === 1 ? "is" : "are"} only in Google Analytics.</p> : null}
              {check.spam ? <p className="m-0 text-cms-text">{number(check.spam)} more {check.spam === 1 ? "was" : "were"} spam or bots, and {check.spam === 1 ? "isn’t" : "aren’t"} counted.</p> : null}
              {missed ? <p className="m-0 mt-1 border-t border-cms-line pt-2 leading-5 text-cms-muted">Visitors, sessions and views come from Google Analytics, so the real figures are likely higher.</p> : null}
            </>
          )}
          {check ? <Button className="mt-1 justify-self-start" onClick={() => { setOpen(false); onReasons(); }}>{missed ? `See why ${number(missed)} ${missed === 1 ? "was" : "were"} missed` : "See submissions"}<ArrowRightIcon aria-hidden="true" size={12} /></Button> : null}
        </div>
      </PopoverPopup>
    </Popover.Root>
  );
}

export type OpenMessages = (form?: string) => void;

function Tile({ about, action, children, label, value }: { about?: ReactNode; action?: ReactNode; children: ReactNode; label: string; value: number }) {
  return (
    <div className="grid min-w-0 content-start gap-1 bg-cms-bg px-4 py-3">
      <div className="flex items-center gap-1.5 text-ui text-cms-muted">
        <span className="truncate">{label}</span>
        {about}
      </div>
      <div className="text-figure font-semibold text-cms-text">{number(value)}</div>
      <div className="flex h-4 items-center justify-between gap-2 text-ui text-cms-subtle">
        <span className="min-w-0 truncate">{children}</span>
        {action}
      </div>
    </div>
  );
}

/** The platform's own count, what the provider has of it, what it missed, and the spam that neither should count. */
export function FormTiles({ before, check, form, onOpenMessages, zone }: { /** The period before, by itself. */ before?: ReportRow; check: FormCheck; form?: string; onOpenMessages?: OpenMessages; zone: string }) {
  const { extra, provider, spam, spamCounted, submissions } = check;
  const missed = missedBy(check);
  const seen = submissions - missed;
  const share = submissions ? Math.round(seen / submissions * 100) : 0;
  return (
    // The lines between the tiles are the gaps, whether they stand in one row or two.
    <div aria-label="Totals" className={cn("grid grid-cols-2 gap-px border-b border-cms-line bg-cms-line", provider !== undefined && "@[53rem]:grid-cols-4")} role="group">
      <Tile about={<Rules zone={zone} />} action={submissions && onOpenMessages ? <Button onClick={() => onOpenMessages(form)}>Open submissions</Button> : null} label="Submissions" value={submissions}><SinceBefore before={before} column={ANALYTICS_REPORTS.submissions.columns[1]} row={{ submissions }} /></Tile>
      {provider === undefined ? null : (
        <>
          <Tile label="Seen by Google Analytics" value={provider}>
            {spamCounted || extra ? [`${number(seen)} real`, spamCounted && `${number(spamCounted)} spam`, extra && `${number(extra)} other`].filter(Boolean).join(", ") : `${share}% of submissions`}
          </Tile>
          <Tile label="Missed by Google Analytics" value={missed}>{missed ? `${100 - share}% of submissions` : "Nothing is missing"}</Tile>
        </>
      )}
      <Tile action={spam && onOpenMessages ? <Button onClick={() => onOpenMessages(SPAM)}>Open spam</Button> : null} label="Spam or bots" value={spam}>{spam ? `Not in the ${number(submissions)}` : "None found"}</Tile>
    </div>
  );
}

function Reason({ count, detail, label, most }: { count: number; detail: string; label: string; most: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_25%_2.5rem] items-center gap-x-3 py-2 @3xl:grid-cols-[13rem_25%_2.5rem_minmax(0,1fr)]">
      <span className="text-cms-text">{label}</span>
      <span aria-hidden="true" className="@max-3xl:row-span-2"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-draft forced-colors:bg-[Highlight]" style={{ width: `${count / most * 100}%` }} /></span>
      <span className="text-right tabular-nums text-cms-text @max-3xl:row-span-2">{number(count)}</span>
      <span className="text-cms-subtle @max-3xl:row-start-2 @3xl:pl-6">{detail}</span>
    </li>
  );
}

/** Why the provider has fewer, with a number beside each reason. */
export function MissedReasons({ check }: { check: FormCheck }) {
  const reasons = reasonsOf(check);
  const most = Math.max(...reasons.map(([, count]) => count), 1);
  return (
    <section aria-label="Why the counts differ" className="grid gap-1 border-b border-cms-line p-4 text-ui text-cms-subtle">
      <h2 className="m-0 text-ui-lg font-semibold text-cms-text">{reasons.length ? `Why Google Analytics missed ${number(missedBy(check))}` : "Google Analytics has every submission"}</h2>
      {reasons.length ? <p className="m-0 mb-1.5">They still reached you. Google Analytics just couldn’t record them.</p> : null}
      {reasons.length ? (
        <ul className="m-0 list-none divide-y divide-cms-line p-0">
          {reasons.map(([reason, count]) => <Reason count={count} key={reason} most={most} {...MISSED_REASONS[reason]} />)}
        </ul>
      ) : null}
      {check.extra ? <p className="m-0">{number(check.extra)} {check.extra === 1 ? "is" : "are"} only in Google Analytics, such as messages deleted here after it counted them.</p> : null}
    </section>
  );
}

/** What the platform's own count holds. */
function Rules({ zone }: { zone: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label="What counts as a submission" className={cn("-my-1 -ml-1 grid size-6 shrink-0 place-items-center rounded-cms-sm text-cms-subtle transition-colors hover:bg-cms-raised aria-expanded:bg-cms-raised", focusRing)} closeDelay={150} delay={60} openOnHover>
        <InfoIcon aria-hidden="true" size={14} />
      </Popover.Trigger>
      <PopoverPopup align="start" className="w-80" collisionPadding={8}>
        <div className="grid gap-2 p-3 leading-5 text-cms-muted">
          <Popover.Title className="m-0 text-ui-lg font-semibold text-cms-text">What counts as a submission</Popover.Title>
          <p className="m-0">Counted: every form sent, including your own tests until you delete them.</p>
          <p className="m-0">Not counted: spam, and bookings that staff add.</p>
          <p className="m-0">Days are in {zone.replaceAll("_", " ")} time.</p>
        </div>
      </PopoverPopup>
    </Popover.Root>
  );
}

/** Over the list of forms: the platform's own count beside the provider's, and what separates them. */
export function FormsComparison({ before, forms: { total, zone }, onOpenMessages }: { before?: readonly ReportRow[]; forms: NonNullable<AnalyticsReport["forms"]>; onOpenMessages?: OpenMessages }) {
  const earlier = before?.reduce((sum, row) => sum + (Number(row.submissions) || 0), 0);
  return (
    <div className="@container shrink-0">
      <FormTiles before={earlier ? { submissions: earlier } : undefined} check={total} onOpenMessages={onOpenMessages} zone={zone} />
      {total.provider === undefined ? null : <MissedReasons check={total} />}
    </div>
  );
}
