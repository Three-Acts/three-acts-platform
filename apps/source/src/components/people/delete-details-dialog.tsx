import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArchiveIcon, CheckCircleIcon, TrashIcon, WarningIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { copyText } from "../../lib/copy-text";
import { useSiteTimeZone } from "../../cms/backend-context";
import { describeCmsError } from "../../cms/errors";
import { isCmsError, type CmsPeopleAdapter, type PersonDetails } from "../../cms/types";
import { buttonVariants, Button, DetailList, DetailRow, FormField, Input, Modal } from "../atoms";
import { FORM_SUBMISSIONS_ID, itemHash } from "../site/site-areas";
import { alreadyGone, cancels, doneTitle, goes, gone, hasDetails, left, removed, stays, todo, together, type DeleteScope, type DetailRowCopy, type TodoCopy } from "./delete-details";

export type DeleteDetailsAdapter = Required<Pick<CmsPeopleAdapter, "personDetails" | "deletePersonDetails" | "deletePerson">>;

type Props = {
  adapter: DeleteDetailsAdapter;
  /** Skips the search when the person is already known. */
  email?: string;
  /** Where focus goes after a delete, when what opened this went with the person. */
  finalFocus?: () => HTMLElement | true;
  onClose: () => void;
  onDeleted: (deleted: { email: string; accountId: string | null; scope: DeleteScope }) => void;
  onDenied: () => void;
  site: string;
};

type Step =
  | { kind: "search"; error?: string }
  /** `trying` is a delete that didn't confirm: what's left says whether it went through. `refused` when it can't have. */
  | { kind: "reading"; email: string; notice?: string; error?: string; trying?: { details: PersonDetails; scope: DeleteScope; refused: boolean; went?: PersonDetails } }
  /** `went` is what a delete that stopped halfway removed, so that the result can name all of it. */
  | { kind: "choose"; details: PersonDetails; went?: PersonDetails; notice?: string; busy?: boolean }
  | { kind: "done"; details: PersonDetails; scope: DeleteScope };

/** The top edge stays put while the list below it changes. */
const place = "top-[7.5vh] translate-y-0";

/** Staff delete what the site holds about one person, after seeing what goes and what stays. */
export function DeleteDetailsDialog({ adapter, email: known, finalFocus, onClose, onDeleted, onDenied, site }: Props) {
  const id = useId();
  const timeZone = useSiteTimeZone();
  const [address, setAddress] = useState(known ?? "");
  const [scope, setScope] = useState<DeleteScope>("details");
  const [step, setStep] = useState<Step>(known ? { kind: "reading", email: known } : { kind: "search" });
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLFormElement>(null);
  const finishDelete = (details: PersonDetails, done: DeleteScope) => {
    onDeleted({ email: details.email, accountId: details.accountId, scope: done });
    setStep({ kind: "done", details, scope: done });
  };
  const finish = useEffectEvent(finishDelete);
  const denied = useEffectEvent(onDenied);
  // The lists behind this follow at once, however it is closed.
  const report = useEffectEvent(({ accountId, email }: PersonDetails) => onDeleted({ email, accountId, scope: "details" }));
  const reading = step.kind === "reading" && !step.error ? step : null;
  useEffect(() => {
    if (!reading) return;
    let cancelled = false;
    adapter.personDetails({ email: reading.email }).then(
      (details) => {
        if (cancelled) return;
        const { notice, trying } = reading;
        if (trying?.scope === "sign-in" && !details.accountId) return finish(trying.details, trying.scope);
        let went = trying?.went;
        if (trying?.scope === "details" && (!trying.refused || !hasDetails(details))) {
          const now = removed(trying.details, details);
          if (hasDetails(now)) went = went ? together(went, now) : now;
          if (!hasDetails(details)) return finish(went ?? trying.details, trying.scope);
          if (hasDetails(now)) report(now);
        }
        setStep({ kind: "choose", details, went, notice: notice && went ? notice + alreadyGone(went) : notice });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (isCmsError(error) && (error.code === "forbidden" || error.code === "unauthorized")) denied();
        else if (isCmsError(error) && error.code === "validation") setStep({ kind: "search", error: error.message });
        else setStep({ ...reading, error: describeCmsError(error) });
      }
    );
    return () => { cancelled = true; };
  }, [adapter, reading]);

  const at = step.kind;
  useLayoutEffect(() => {
    // Move focus as the previous step goes. On first open the portal may mount a frame later.
    const target = () => search.current?.querySelector("input") ?? heading.current;
    const current = target();
    if (current) return current.focus();
    const frame = requestAnimationFrame(() => target()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [at]);

  async function remove(details: PersonDetails, chosen: DeleteScope, went?: PersonDetails) {
    setStep({ kind: "choose", details, went, busy: true });
    try {
      if (chosen === "sign-in") await adapter.deletePerson(details.accountId!);
      else await adapter.deletePersonDetails({ email: details.email, revision: details.revision });
    } catch (error) {
      if (isCmsError(error) && (error.code === "forbidden" || error.code === "unauthorized")) return onDenied();
      // Look again whatever went wrong, so the list shows what is really left.
      const changed = isCmsError(error) && (error.code === "conflict" || error.code === "not_found");
      const notice = changed ? "Something changed while this was open. Check the list, then delete again." : describeCmsError(error);
      setStep({ kind: "reading", email: details.email, notice, trying: { details, scope: chosen, refused: changed, went } });
      return;
    }
    finishDelete(went ? together(went, details) : details, chosen);
  }

  const lookupTitle = "Delete someone’s details";
  const another = () => { setAddress(""); setScope("details"); setStep({ kind: "search" }); };

  if (step.kind === "search") {
    return (
      <Modal className={place} footer={<><Button onClick={onClose}>Cancel</Button><Button form={id} type="submit" variant="primary">Find details</Button></>} onClose={onClose} open title={lookupTitle}>
        <form id={id} onSubmit={(event) => { event.preventDefault(); setStep({ kind: "reading", email: address.trim() }); }} ref={search}>
          <FormField descriptionBelow description={`Finds everything under this exact address on ${site}. You see it all before anything is deleted.`} error={step.error} label="Their email address">
            <Input autoComplete="off" maxLength={320} onChange={(event) => { setAddress(event.target.value); if (step.error) setStep({ kind: "search" }); }} required type="email" value={address} />
          </FormField>
        </form>
      </Modal>
    );
  }

  if (step.kind === "reading") {
    // After a delete, what happened isn’t known until this is back.
    const pending = Boolean(step.trying && !step.error);
    return (
      <Modal className={place} footer={<><Button disabled={pending} onClick={onClose}>Cancel</Button>{step.error ? <Button onClick={() => setStep({ ...step, error: undefined })} variant="primary">Try again</Button> : null}</>} onClose={pending ? () => {} : onClose} open title={lookupTitle}>
        <h3 className="m-0 text-ui font-medium outline-none" ref={heading} tabIndex={-1}>
          <span role={step.error ? "alert" : "status"}>{step.error ?? (step.trying ? "Checking what’s left…" : `Looking for ${step.email}…`)}</span>
        </h3>
      </Modal>
    );
  }

  const { details } = step;
  // Fades out at the footer while there is more to read.
  const body = "grid gap-4 px-3 py-4 data-[overflow-y-end]:mask-b-from-[calc(100%-1.5rem)]";
  const intro = (text: ReactNode) => <h3 className="m-0 min-w-0 break-words text-ui font-normal text-cms-muted outline-none" ref={heading} tabIndex={-1}>{text}</h3>;

  if (step.kind === "done") {
    const next = todo(details, step.scope, (recordId) => itemHash("forms", { collectionId: FORM_SUBMISSIONS_ID, recordId }), timeZone);
    return (
      <Modal className={place} bodyClassName={body} finalFocus={finalFocus} footer={<>{known ? null : <Button onClick={another}>Look up another address</Button>}<Button onClick={onClose}>Close</Button></>} onClose={onClose} open title={doneTitle(details, step.scope)}>
        {intro(
          <span className="flex items-start gap-2">
            <CheckCircleIcon aria-hidden="true" className="mt-px shrink-0 text-cms-success" size={14} />
            {gone(details, step.scope, site)}
          </span>
        )}
        <Group action={next.length > 1 ? <CopyList email={details.email} next={next} /> : null} icon={<WarningIcon aria-hidden="true" className="text-cms-draft" size={14} />} title="Still to do">
          {next.length > 1 ? <p className="m-0 mb-4 text-cms-muted">Finish this or copy it before you close. It isn’t shown again.</p> : null}
          <ul className="m-0 grid list-none gap-3 p-0">
            {next.map(({ action, text }, index) => (
              <li className="flex items-start justify-between gap-4" key={index}>
                <span className="min-w-0 whitespace-pre-line break-words text-cms-text">{text}</span>
                {action ? <Action {...action} /> : null}
              </li>
            ))}
          </ul>
        </Group>
        <Rows icon={<ArchiveIcon aria-hidden="true" size={14} />} rows={left(details, step.scope, timeZone)} title="Stays" />
      </Modal>
    );
  }

  if (!hasDetails(details)) {
    const kept = details.orders + details.payments + details.mentions.length > 0 || details.accountsAt;
    return (
      <Modal className={place} bodyClassName={body} footer={<><Button onClick={onClose}>Close</Button><Button onClick={another} variant="primary">Try another address</Button></>} onClose={onClose} open title="Nothing to delete">
        {intro(kept
          ? `${site} has no account, form submissions, bookings or reviews under ${details.email}.`
          : `${site} has nothing under ${details.email}: no account, form submissions, bookings, reviews or orders, and no message mentions it. They may have used another email address.`)}
        {kept ? <Rows icon={<ArchiveIcon aria-hidden="true" size={14} />} rows={stays(details, "details", timeZone)} title="Stays" /> : null}
      </Modal>
    );
  }

  // Once some of it has gone, the rest has to follow.
  const { went } = step;
  const choice = details.signInOnly && !went;
  const chosen = choice ? scope : "details";
  const name = details.name || went?.name;
  const warning = chosen === "details" && cancels(details);
  return (
    <Modal
      className={place}
      bodyClassName={body}
      footer={
        <>
          <span className="mr-1.5 text-ui text-cms-text">You can’t undo this.</span>
          <Button disabled={step.busy} onClick={onClose}>{went ? "Close" : "Cancel"}</Button>
          <Button disabled={step.busy} focusableWhenDisabled onClick={() => void remove(details, chosen, went)} variant="danger">
            {step.busy ? "Deleting…" : chosen === "sign-in" ? "Delete sign-in" : went ? "Delete the rest" : "Delete details"}
          </Button>
        </>
      }
      footerStart={known ? undefined : <Button disabled={step.busy} onClick={another}>Back</Button>}
      // A delete that has started finishes, so its result has to stay on screen.
      onClose={step.busy ? () => {} : onClose}
      open
      title={name ? `Delete ${name}’s details` : lookupTitle}
    >
      {intro(<><span className="text-cms-text">{details.email}</span> on {site}{details.accountId || details.orders || details.accountsAt ? "" : ". They have no account or orders."}</>)}
      {step.notice ? <Notice tone="problem">{step.notice}</Notice> : null}
      {choice ? (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={step.busy}>
          <legend className="sr-only">What to delete</legend>
          <Choice
            checked={chosen === "details"}
            description={`Use this when someone asks you to delete their details.${details.orders ? " Their name, contact details and address stay on the orders." : ""}`}
            label={details.orders ? "Delete everything except their orders" : "Delete everything"}
            name={`${id}-scope`}
            onSelect={() => setScope("details")}
          />
          <Choice
            checked={chosen === "sign-in"}
            description="They can’t sign in, or sign up again with this email address. Use this only if a law makes you keep their other details."
            label="Delete only their sign-in"
            name={`${id}-scope`}
            onSelect={() => setScope("sign-in")}
          />
        </fieldset>
      ) : null}
      {warning ? <Notice tone="warning">{warning}</Notice> : null}
      <Rows danger icon={<TrashIcon aria-hidden="true" size={14} />} rows={goes(details, chosen, timeZone)} title="Will be deleted" />
      <Rows icon={<ArchiveIcon aria-hidden="true" size={14} />} rows={stays(details, chosen, timeZone)} title="Stays" />
    </Modal>
  );
}

function Group({ action, children, danger, icon, title }: { action?: ReactNode; children: ReactNode; danger?: boolean; icon: ReactNode; title: string }) {
  return (
    <section className="border-t border-cms-line pt-4">
      <h4 className="m-0 mb-2.5 flex items-center gap-2 text-ui font-semibold text-cms-text"><span className={cn("shrink-0", danger && "text-cms-danger")}>{icon}</span>{title}{action}</h4>
      {/* In line with the heading, past its icon. */}
      <div className="pl-5.5">{children}</div>
    </section>
  );
}

function Rows({ rows, ...group }: { danger?: boolean; icon: ReactNode; rows: DetailRowCopy[]; title: string }) {
  if (!rows.length) return null;
  return (
    <Group {...group}>
      <DetailList className="gap-2">
        {rows.map(({ label, value }) => (
          <DetailRow key={label} label={<span className="text-cms-text">{label}</span>}><span className="whitespace-pre-line text-cms-muted">{value}</span></DetailRow>
        ))}
      </DetailList>
    </Group>
  );
}

function Notice({ children, tone }: { children: string; tone: "warning" | "problem" }) {
  return (
    <p className={cn("m-0 flex items-start gap-2 rounded-cms-sm border p-3", tone === "problem" ? "border-cms-danger-line bg-cms-danger-surface text-cms-danger" : "border-cms-draft-line bg-cms-draft-surface text-cms-draft")} role={tone === "problem" ? "alert" : undefined}>
      <WarningIcon aria-hidden="true" className="mt-px shrink-0" size={14} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Opens beside this dialog, so that the list stays. */
const Action = ({ href, label }: { href: string; label: string }) => <a className={cn(buttonVariants({ size: "sm", variant: "normal" }), "-mt-1.5 shrink-0")} href={href} rel="noreferrer" target="_blank">{label}</a>;

/** The list goes with the dialog, and some of it takes longer than that. */
function CopyList({ email, next }: { email: string; next: TodoCopy[] }) {
  const [copied, setCopied] = useState<boolean>();
  return (
    <Button className="-my-1.5 ml-auto shrink-0" onClick={() => void copyText([email, ...next.map(({ text }) => `- ${text}`)].join("\n")).then(setCopied)} size="sm">
      <span aria-live="polite">{copied === undefined ? "Copy list" : copied ? "Copied" : "Couldn’t copy"}</span>
    </Button>
  );
}

/** One answer: a native radio, drawn as the import screen draws its own, with what it means underneath. */
function Choice({ checked, description, label, name, onSelect }: { checked: boolean; description: string; label: string; name: string; onSelect: () => void }) {
  const id = useId();
  return (
    <label className="cursor-default">
      <input aria-describedby={id} aria-label={label} checked={checked} className="peer sr-only" name={name} onChange={onSelect} type="radio" />
      <span className={cn("flex items-start gap-2.5 rounded-cms-sm border px-3 py-2.5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-solid peer-focus-visible:outline-cms-accent", checked ? "border-cms-accent bg-cms-accent/10" : "border-cms-line-strong hover:border-cms-track")}>
        <span aria-hidden="true" className={cn("mt-px size-3.5 shrink-0 rounded-full border bg-cms-surface", checked ? "border-4 border-cms-accent" : "border-cms-track")} />
        <span className="min-w-0">
          <span className="block font-medium text-cms-text">{label}</span>
          <span className="mt-0.5 block text-cms-muted" id={id}>{description}</span>
        </span>
      </span>
    </label>
  );
}
