import { useRef, useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { ArrowRightIcon, InfoIcon, WarningIcon } from "@phosphor-icons/react";
import { MISSED_REASONS, missedBy, type AnalyticsReport, type FormCheck, type MissedReason } from "@three-acts/sdk/analytics";
import { cn } from "../../lib/class-names";
import { Button, focusRing, PopoverPopup } from "../atoms";
import { formatNumber } from "./report-values";

const number = (value: number) => formatNumber(value, "number");
const plural = (count: number, one: string, many = `${one}s`) => count === 1 ? one : many;

/** The reasons that apply, most first. What nobody knows goes last. */
const reasonsOf = ({ missed }: FormCheck) => (Object.entries(missed) as Array<[MissedReason, number]>)
  .sort(([left, one], [right, other]) => Number(left === "unknown") - Number(right === "unknown") || other - one);

function Line({ children, value }: { children: ReactNode; value: number }) {
  return (
    <div className="flex justify-between gap-4">
      <dt>{children}</dt>
      <dd className="m-0 tabular-nums text-cms-text">{number(value)}</dd>
    </div>
  );
}

/**
 * Beside the number of submissions: what it leaves out and what the provider missed, with the way to every reason.
 * A warning only when the two counts differ. It opens on hover, focus and touch, and stays open for its button.
 * It hangs under the whole tile, so the number it explains stays in sight.
 */
export function SubmissionsHint({ className, forms, onReasons }: { className?: string; forms: AnalyticsReport["forms"]; onReasons: () => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const check = forms?.total;
  const compared = check?.provider !== undefined;
  const missed = check ? missedBy(check) : 0;
  const differs = check !== undefined && missed + check.spam + check.extra > 0;
  if (check && !differs) return null;
  const Shown = differs ? WarningIcon : InfoIcon;
  const title = !check ? "Only what Google Analytics counted" : compared
    ? missed ? `Google Analytics captured ${number(check.submissions - missed)} of these ${number(check.submissions)}` : `Google Analytics captured all ${number(check.submissions)}`
    : `${number(check.submissions)} real ${plural(check.submissions, "submission")}`;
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
      <PopoverPopup align="end" anchor={() => trigger.current?.parentElement ?? null} className="w-80" collisionPadding={8}>
        <div className="grid gap-2 p-3">
          <Popover.Title className="m-0 text-ui-lg font-semibold">{title}</Popover.Title>
          {check ? (
            <dl className="m-0 grid gap-1 text-cms-muted">
              {missed ? <Line value={missed}>Not captured by Google Analytics</Line> : null}
              {check.spam ? <Line value={check.spam}>Spam or bots, left out of this number</Line> : null}
              {check.extra ? <Line value={check.extra}>Only in Google Analytics</Line> : null}
            </dl>
          ) : <p className="m-0 leading-5 text-cms-muted">With a filter on, this leaves out anyone who wasn’t tracked. A form doesn’t say which page, country or device it came from.</p>}
          {check ? <Button className="mt-1 justify-self-start" onClick={() => { setOpen(false); onReasons(); }}>{compared ? "See every reason" : "See submissions"}<ArrowRightIcon aria-hidden="true" size={12} /></Button> : null}
        </div>
      </PopoverPopup>
    </Popover.Root>
  );
}

function Stat({ detail, label, tone, value }: { detail: string; label: string; tone?: "warning"; value: number }) {
  return (
    <div className="grid min-w-0 content-start gap-1 border-r border-cms-line px-4 py-3 last:border-r-0">
      <dt className="flex items-center gap-1.5 text-ui text-cms-muted">
        <span className="truncate">{label}</span>
        {tone && value ? <WarningIcon aria-hidden="true" className="shrink-0 text-cms-draft" size={13} weight="fill" /> : null}
      </dt>
      <dd className="m-0 text-figure font-semibold text-cms-text">{number(value)}</dd>
      <dd className="m-0 truncate text-ui text-cms-subtle">{detail}</dd>
    </div>
  );
}

function Reason({ count, detail, label, most }: { count: number; detail: string; label: string; most: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_20%_2.5rem] items-center gap-3 py-1.5 text-ui">
      <span className="min-w-0">
        <span className="block text-cms-text">{label}</span>
        <span className="block text-cms-subtle">{detail}</span>
      </span>
      <span aria-hidden="true"><span className="block h-1.5 min-w-0.5 rounded-r-cms bg-cms-draft forced-colors:bg-[Highlight]" style={{ width: `${count / most * 100}%` }} /></span>
      <span className="text-right tabular-nums text-cms-text">{number(count)}</span>
    </li>
  );
}

/** Why the provider has fewer, with a number under each reason. */
export function MissedReasons({ check }: { check: FormCheck }) {
  const reasons = reasonsOf(check);
  const most = Math.max(...reasons.map(([, count]) => count), 1);
  return reasons.length ? (
    <ul className="m-0 list-none divide-y divide-cms-line p-0">
      {reasons.map(([reason, count]) => <Reason count={count} key={reason} most={most} {...MISSED_REASONS[reason]} />)}
    </ul>
  ) : <p className="m-0 py-1.5 text-ui text-cms-subtle">Google Analytics captured every one.</p>;
}

/** What each count holds that the other doesn't, apart from the submissions Google missed. */
export function LeftOut({ check: { extra, provider, spam, spamCounted }, onOpenSpam }: { check: FormCheck; onOpenSpam?: () => void }) {
  return (
    <dl className="m-0 grid gap-3 text-ui">
      <div className="grid gap-0.5">
        <dt className="flex min-h-6 items-center justify-between gap-3 text-cms-text">
          <span>{spam ? `${number(spam)} spam or bots` : "No spam or bots"}</span>
          {spam && onOpenSpam ? <Button onClick={onOpenSpam}>Open spam</Button> : null}
        </dt>
        <dd className="m-0 text-cms-subtle">
          {spam ? "Caught by the form’s hidden field, or marked by someone here." : "If a robot got through, open its message in Forms and mark it as spam."}
          {spamCounted ? ` Google Analytics counted ${number(spamCounted)} of them as real.` : ""}
        </dd>
      </div>
      {provider !== undefined && extra ? (
        <div className="grid gap-0.5">
          <dt className="text-cms-text">{number(extra)} only in Google Analytics</dt>
          <dd className="m-0 text-cms-subtle">Such as messages that were deleted here after they were counted.</dd>
        </div>
      ) : null}
    </dl>
  );
}

const headingClass = "m-0 mb-1 text-ui-lg font-semibold text-cms-text";

/** Over the list of forms: the platform's own count beside the provider's, and what separates them. */
export function FormsComparison({ forms: { total, zone }, onOpenSpam }: { forms: NonNullable<AnalyticsReport["forms"]>; onOpenSpam?: () => void }) {
  const { provider, spam, submissions } = total;
  const missed = missedBy(total);
  const share = (count: number) => submissions ? formatNumber(count / submissions, "percent", true) : "0%";
  return (
    <div className="@container shrink-0 border-b border-cms-line">
      <dl aria-label="Totals" className="m-0 grid auto-cols-fr grid-flow-col border-b border-cms-line" role="group">
        <Stat detail="Real messages received" label="Submissions" value={submissions} />
        {provider === undefined ? null : <Stat detail={`${share(submissions - missed)} of the real ones`} label="In Google Analytics" value={provider} />}
        {provider === undefined ? null : <Stat detail={missed ? `${share(missed)} of the real ones` : "Nothing is missing"} label="Not captured" tone="warning" value={missed} />}
        <Stat detail="Left out of Submissions" label="Spam or bots" value={spam} />
      </dl>
      <div className="grid @3xl:grid-cols-2">
        {provider === undefined ? null : (
          <section aria-labelledby="forms-missed" className="border-cms-line p-4 @3xl:border-r">
            <h2 className={headingClass} id="forms-missed">Why Google Analytics missed {missed ? number(missed) : "none"}</h2>
            <MissedReasons check={total} />
          </section>
        )}
        <section aria-labelledby="forms-left-out" className="grid content-start gap-3 p-4">
          <h2 className={cn(headingClass, "mb-0")} id="forms-left-out">Not counted as submissions</h2>
          <LeftOut check={total} onOpenSpam={onOpenSpam} />
          <p className="m-0 text-ui text-cms-subtle">Test messages count until someone deletes them. Bookings that staff add don’t. Days are in {zone.replaceAll("_", " ")} time.</p>
        </section>
      </div>
    </div>
  );
}
