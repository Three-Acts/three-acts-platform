import { useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { DotsThreeIcon, FlagIcon, PencilSimpleIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { ANNOTATION_LIMITS, type ChartAnnotation, type ChartAnnotationInput } from "@three-acts/sdk/analytics";
import type { Days } from "../../cms/analytics";
import { requestProblem } from "../../cms/errors";
import { cn } from "../../lib/class-names";
import { BareIconButton, Button, ConfirmDialog, focusRing, FormField, Input, MenuItem, MenuPopup, PopoverFooter, PopoverHeader, PopoverPopup, Textarea, useToast } from "../atoms";
import { DatePicker } from "../atoms/date-picker";
import { periodDates } from "./period";
import type { useAnnotations } from "./use-annotations";

export type AnnotationDraft = ChartAnnotationInput & { id?: string };

type ChartAnnotationsProps = {
  annotations: ReturnType<typeof useAnnotations>;
  days: Days;
  draft?: AnnotationDraft;
  onDraft: (draft?: AnnotationDraft) => void;
  /** Where a day is across the plot, from 0 to 1. */
  x: (date: string) => number;
};

const at = (share: number) => `${share * 100}%`;
const markerClass = "absolute top-full grid size-4.5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full";
const asDays = ({ from, to = from }: Pick<ChartAnnotationInput, "from" | "to">): Days => ({ from, to });

/** Notes on the chart's days (Figma AnnotationMarker): a flag on the date line, and a line up. Several days are shaded. */
export function ChartAnnotations({ annotations: { items, remove, save }, days, draft, onDraft, x }: ChartAnnotationsProps) {
  const [deleting, setDeleting] = useState<ChartAnnotation>();
  const marker = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const shown = items.filter(({ id }) => id !== draft?.id);

  // On a long period two flags can land on the same spot, so close ones share a flag.
  const reach = Math.round((Date.parse(days.to) - Date.parse(days.from)) / 86_400_000 / 50) * 86_400_000;
  const groups: ChartAnnotation[][] = [];
  for (const annotation of shown) {
    const last = groups.at(-1);
    if (last && Date.parse(annotation.from) - Date.parse(last[0].from) <= reach) last.push(annotation);
    else groups.push([annotation]);
  }

  function drop({ id, title }: ChartAnnotation) {
    remove(id).catch((error: unknown) => toast.push({ tone: "error", title: `Couldn’t delete “${title}”`, description: requestProblem(error).message }));
  }

  return (
    <div className="pointer-events-none absolute inset-0">
      {groups.map((group) => <Flag days={days} group={group} key={group[0].id} onDelete={setDeleting} onEdit={onDraft} x={x} />)}
      {draft ? (
        <>
          <Extent days={days} tone="accent" value={asDays(draft)} x={x} />
          <span aria-hidden="true" className={cn(markerClass, "bg-cms-accent text-cms-accent-ink")} ref={marker} style={{ left: at(x(draft.from)) }}><FlagIcon size={10} weight="fill" /></span>
          <Popover.Root onOpenChange={(open) => { if (!open) onDraft(undefined); }} open>
            <PopoverPopup align="center" anchor={marker} collisionPadding={8} initialFocus={() => popup.current?.querySelector("input")} ref={popup} sideOffset={7}>
              <AnnotationForm draft={draft} onChange={onDraft} onClose={() => onDraft(undefined)} onSave={save} />
            </PopoverPopup>
          </Popover.Root>
        </>
      ) : null}
      <ConfirmDialog
        description="It’s also removed from Google Analytics. You can’t undo this."
        onConfirm={() => { if (deleting) drop(deleting); }}
        onOpenChange={(open) => { if (!open) setDeleting(undefined); }}
        open={Boolean(deleting)}
        title={`Delete “${deleting?.title ?? ""}”?`}
      />
    </div>
  );
}

const TONES = {
  rest: { line: "bg-cms-track", fill: "bg-cms-track/25" },
  open: { line: "bg-cms-text", fill: "bg-cms-track/50" },
  accent: { line: "bg-cms-accent", fill: "bg-cms-accent/20" }
};

/** The line over a day, or the shade over several, as far as the chart shows them. */
function Extent({ days, tone, value: { from, to }, x }: { days: Days; tone: keyof typeof TONES; value: Days; x: ChartAnnotationsProps["x"] }) {
  const { fill, line } = TONES[tone];
  const start = x(from);
  const end = x(to);
  return (
    <span aria-hidden="true" className={cn("absolute inset-y-0", from !== to && fill)} style={{ left: at(start), width: at(end - start) }}>
      {from >= days.from ? <span className={cn("absolute inset-y-0 left-0 w-px -translate-x-1/2", line)} /> : null}
      {from !== to && to <= days.to ? <span className={cn("absolute inset-y-0 right-0 w-px translate-x-1/2", line)} /> : null}
      {from !== to ? <span className={cn("absolute inset-x-0 bottom-0 h-0.5 translate-y-1/2", line)} /> : null}
    </span>
  );
}

type FlagProps = Pick<ChartAnnotationsProps, "days" | "x"> & { group: ChartAnnotation[]; onDelete: (annotation: ChartAnnotation) => void; onEdit: (annotation: ChartAnnotation) => void };

function Flag({ days, group, onDelete, onEdit, x }: FlagProps) {
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const tone = choosing ? "accent" : open ? "open" : "rest";
  const names = group.map(({ title }) => title).join(", ");
  const act = (run: () => void) => () => { setOpen(false); run(); };
  return (
    <>
      {group.map((annotation) => <Extent days={days} key={annotation.id} tone={tone} value={asDays(annotation)} x={x} />)}
      <Popover.Root onOpenChange={setOpen} open={open || choosing}>
        <Popover.Trigger
          aria-label={`Annotation: ${names}`}
          className={cn(
            markerClass, "pointer-events-auto z-10 ring-2 ring-cms-bg transition-colors", focusRing,
            tone === "accent" ? "bg-cms-accent text-cms-accent-ink" : tone === "open" ? "bg-cms-raised text-cms-text outline-1 outline-solid outline-cms-text" : "bg-cms-raised text-cms-muted"
          )}
          closeDelay={150}
          delay={60}
          openOnHover
          style={{ left: at(x(group[0].from)) }}
        >
          <FlagIcon aria-hidden="true" size={10} weight="fill" />
        </Popover.Trigger>
        <PopoverPopup align="center" aria-label={names} collisionPadding={8} sideOffset={7}>
          {group.map((annotation, index) => (
            <div className={cn(index > 0 && "border-t border-cms-line")} key={annotation.id}>
              <PopoverHeader
                end={annotation.fixed ? null : (
                  <Menu.Root onOpenChange={setChoosing}>
                    <Menu.Trigger render={<BareIconButton aria-label={`Actions for ${annotation.title}`} />}><DotsThreeIcon aria-hidden="true" size={14} weight="bold" /></Menu.Trigger>
                    <MenuPopup align="end" className="w-52">
                      <MenuItem icon={<PencilSimpleIcon size={13} />} onClick={act(() => onEdit(annotation))}>Edit</MenuItem>
                      <MenuItem icon={<TrashIcon size={13} />} onClick={act(() => onDelete(annotation))}>Delete</MenuItem>
                    </MenuPopup>
                  </Menu.Root>
                )}
                title={annotation.title}
              />
              <div className="grid gap-1 p-3 leading-5">
                <span className="text-cms-muted">{periodDates(asDays(annotation))}</span>
                {annotation.description ? <p className="m-0 wrap-anywhere text-cms-text">{annotation.description}</p> : null}
              </div>
            </div>
          ))}
        </PopoverPopup>
      </Popover.Root>
    </>
  );
}

type AnnotationFormProps = { draft: AnnotationDraft; onChange: (draft: AnnotationDraft) => void; onClose: () => void; onSave: (input: ChartAnnotationInput, id?: string) => Promise<void> };

function AnnotationForm({ draft: { description = "", from, id, title, to }, onChange, onClose, onSave }: AnnotationFormProps) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [untitled, setUntitled] = useState(false);
  const draft = { description, from, id, title, to };

  async function submit() {
    if (!title.trim()) return setUntitled(true);
    setSaving(true);
    setProblem(undefined);
    try {
      await onSave({ title: title.trim(), description: description.trim(), from, ...(to && to !== from && { to }) }, id);
      onClose();
    } catch (error) {
      setProblem(requestProblem(error).message);
      setSaving(false);
    }
  }

  return (
    <form className="contents" noValidate onSubmit={(event) => { event.preventDefault(); if (!saving) void submit(); }}>
      <PopoverHeader end={<Popover.Close render={<BareIconButton aria-label="Close" />}><XIcon aria-hidden="true" size={13} /></Popover.Close>} title={id ? "Edit annotation" : "Add annotation"} />
      <div className="grid gap-3 p-3">
        <FormField className="mb-0" error={untitled ? "Enter a title." : undefined} label="Title" required>
          <Input maxLength={ANNOTATION_LIMITS.title} onValueChange={(next) => { setUntitled(false); onChange({ ...draft, title: next }); }} required value={title} />
        </FormField>
        <FormField className="mb-0" label="Date" required>
          <DatePicker endDate="optional" onChange={(value) => { if (value) onChange({ ...draft, from: value.from, to: value.to }); }} value={{ from, ...(to && { to }) }} />
        </FormField>
        <FormField className="mb-0" label="Description">
          <Textarea className="min-h-19 resize-none" maxLength={ANNOTATION_LIMITS.description} onChange={({ target }) => onChange({ ...draft, description: target.value })} value={description} />
        </FormField>
        {problem ? <p className="m-0 text-cms-danger" role="alert">{problem}</p> : null}
      </div>
      <PopoverFooter end={<><Button onClick={onClose}>Cancel</Button><Button disabled={saving} type="submit" variant="primary">{id ? "Save" : "Add"}</Button></>} />
    </form>
  );
}
