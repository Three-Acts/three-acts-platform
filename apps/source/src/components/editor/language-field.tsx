import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { isLocalizable, isReadOnlyField, type CmsField, type CmsRecordValue } from "../../cms/types";
import { cn } from "../../lib/class-names";
import { useLanguages } from "../../workspace";
import { FieldAside, focusRing, TextLanguage } from "../atoms";
import { fieldFocusTarget } from "./field-focus";
import { useUndoToast } from "./use-undo-toast";

type LanguageFieldProps = {
  /** The field's control, showing its value in the language chosen in the top bar. */
  children: ReactNode;
  editable: boolean;
  field: CmsField;
  /** Null puts the field back to the original. */
  onChange: (value: CmsRecordValue) => void;
  original: CmsRecordValue | undefined;
  /** What the field says in this language itself, if anything. */
  own: CmsRecordValue | undefined;
};

const isEmpty = (value: CmsRecordValue | undefined) => ["", "[]"].includes(String(value ?? "").trim());
const noteClass = "shrink-0 text-ui text-cms-subtle";

/**
 * Frames a field while a language other than the original is shown, and says
 * at its label where the value comes from. One that isn't translated shows the
 * original in grey, as visitors read it. A change to one that all languages
 * share applies to them all.
 */
export function LanguageField({ children, editable, field, onChange, original, own }: LanguageFieldProps) {
  const { current, nameOf, original: originalLanguage } = useLanguages();
  const root = useRef<HTMLDivElement>(null);
  const confirm = useUndoToast(own === undefined ? current : null);
  const source = nameOf("");
  const [before, setBefore] = useState({ current, original });
  if (before.current !== current) setBefore({ current, original });
  if (isReadOnlyField(field)) return children;
  if (!isLocalizable(field)) {
    const changed = before.current === current && (before.original ?? "") !== (original ?? "");
    return (
      <FieldAside value={<span className={cn(noteClass, changed && "text-cms-draft")}>{changed ? null : "Same in every language"}<span role="status">{changed ? `Also changed in ${source}` : null}</span></span>}>
        {children}
      </FieldAside>
    );
  }

  const translated = !isEmpty(own);
  function useOriginal(event: MouseEvent) {
    onChange(null);
    confirm(`${field.label} is back to ${source}`, `The ${nameOf(current)} version was removed.`, () => onChange(own ?? null));
    // This button goes with the translation. From the keyboard, focus moves on to the field.
    if (event.detail === 0) requestAnimationFrame(() => root.current && fieldFocusTarget(root.current)?.focus());
  }
  const aside = isEmpty(original) ? null : !translated ? <span className={noteClass}>{own === undefined ? `From ${source}` : `Empty shows ${source}`}</span> : editable ? (
    <button
      aria-label={`Use ${source} for ${field.label}`}
      className={cn("flex shrink-0 items-center gap-1 rounded-cms-sm text-ui text-cms-muted transition-colors hover:text-cms-text", focusRing)}
      onClick={useOriginal}
      type="button"
    >
      <ArrowCounterClockwiseIcon aria-hidden="true" size={12} />
      Use {source}
    </button>
  ) : null;
  return (
    <div
      className={cn("mb-4 min-w-0 last:mb-0", !translated && "[&_:is(input,textarea,[contenteditable])]:text-cms-subtle!")}
      data-untranslated={translated ? undefined : ""}
      ref={root}
    >
      <TextLanguage value={own === undefined ? originalLanguage : current}><FieldAside value={aside}>{children}</FieldAside></TextLanguage>
    </div>
  );
}
