import { useId, useState } from "react";
import { Field } from "@base-ui/react/field";
import { CheckCircleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { cn } from "../../../lib/class-names";
import { parseSchemaMarkup } from "../../../cms/types";
import { Button, FormField, Input, Textarea } from "../../atoms";
import { LazyArea, retryLazy } from "../../atoms/lazy-area";

/**
 * A page's empty setting means the website uses its own value, so that value
 * is what the field shows and what someone edits. Only a different one is
 * stored: left alone, the field keeps following the website. Cleared, it stays
 * empty to type in, and shows the website's value again once it is left.
 */
function useWebsiteValue(value: string, websiteValue: string, onChange: (value: string) => void) {
  const [cleared, setCleared] = useState(false);
  return {
    shown: value || (cleared ? "" : websiteValue),
    change(next: string) {
      setCleared(!next);
      onChange(next === websiteValue ? "" : next);
    },
    leave: () => setCleared(false)
  };
}

type SeoTextFieldProps = {
  /** What the counter measures when it differs from `value` (e.g. the templated title). */
  countValue?: string;
  /** Shows the value without letting anyone change it. */
  disabled?: boolean;
  /** Inline validation message; replaces the hint while set. */
  error?: string | null;
  /** Hint shown under the control. */
  hint?: string;
  label: string;
  limit?: number;
  mono?: boolean;
  multiline?: boolean;
  onChange: (value: string) => void;
  /** The fallback value the live site uses when this is left empty. */
  placeholder?: string;
  required?: boolean;
  value: string;
  /** What the live website uses while `value` is empty, when it is known. */
  websiteValue?: string;
};

/**
 * A text control with the two things SEO fields need that FieldControl
 * doesn't carry: the fallback as a placeholder, and a soft length budget.
 */
export function SeoTextField({ countValue, disabled, error, hint, label, limit, mono, multiline, onChange, placeholder, required, value, websiteValue = "" }: SeoTextFieldProps) {
  const { shown, change, leave } = useWebsiteValue(value, websiteValue, onChange);
  const counted = countValue ?? shown;
  const isOver = limit !== undefined && counted.length > limit;
  const showMeta = Boolean(error || hint || limit);

  return (
    <FormField label={label} required={required}>
      {showMeta ? (
        <div className="flex items-start justify-between gap-3 text-ui">
          <Field.Description className={cn("m-0 min-w-0", error ? "text-cms-danger" : "text-cms-subtle")}>{error || hint}</Field.Description>
          {limit !== undefined && counted.length > 0 ? (
            <span className={cn("shrink-0 tabular-nums", isOver ? "text-cms-danger" : "text-cms-subtle")}>
              {counted.length} / {limit}
              <span className="sr-only">{isOver ? " characters, over the recommended length" : " characters"}</span>
            </span>
          ) : null}
        </div>
      ) : null}
      {multiline ? (
        <Textarea
          aria-invalid={error ? true : undefined}
          className="min-h-16 resize-y leading-5"
          disabled={disabled}
          onBlur={leave}
          onChange={(event) => change(event.target.value)}
          placeholder={placeholder}
          value={shown}
        />
      ) : (
        <Input
          aria-invalid={error ? true : undefined}
          className={cn(error && "border-cms-danger")}
          disabled={disabled}
          mono={mono}
          onBlur={leave}
          onChange={(event) => change(event.target.value)}
          placeholder={placeholder}
          value={shown}
        />
      )}
    </FormField>
  );
}

const CodeEditor = retryLazy(() => import("../../atoms/code-editor").then(module => ({ default: module.CodeEditor })));

const SCHEMA_PLACEHOLDER = `{
  "@context": "https://schema.org",
  "@type": "WebPage",
  "name": "About"
}`;

/** Both page and site markup use the same validation as the website build. */
export function SchemaMarkupField({ onChange, value: stored, websiteValue = "", label = "JSON-LD", description, readOnly, required }: {
  onChange: (value: string) => void;
  value: string;
  /** The markup the website's code gives this page while `value` is empty. */
  websiteValue?: string;
  label?: string;
  description?: string;
  readOnly?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const { shown: value, change, leave } = useWebsiteValue(stored, websiteValue, onChange);
  const result = parseSchemaMarkup(value);
  const isEmpty = value.trim().length === 0;

  return (
    <FormField htmlFor={id} label={label} labelId={id + "-label"} description={description} descriptionId={id + "-help"} required={required}>
      <div className="flex min-h-6 items-center justify-between gap-3 text-ui">
        <Field.Description
          id={id + "-status"}
          className={cn(
            "m-0 flex min-w-0 items-start gap-1.5",
            isEmpty ? "text-cms-subtle" : result.ok ? "text-cms-success" : "text-cms-danger"
          )}
        >
          {isEmpty ? (
            description ? "No structured data." : "Optional. Added to this page’s structured data alongside the sitewide markup."
          ) : result.ok ? (
            <>
              <CheckCircleIcon aria-hidden="true" className="mt-0.5 shrink-0" size={12} />
              Valid JSON-LD · {result.value.length} object{result.value.length === 1 ? "" : "s"}
            </>
          ) : (
            <>
              <WarningCircleIcon aria-hidden="true" className="mt-0.5 shrink-0" size={12} />
              {result.error}
            </>
          )}
        </Field.Description>
        {result.ok && !isEmpty && !readOnly ? (
          <Button
            onClick={() => change(JSON.stringify(result.value.length === 1 ? result.value[0] : result.value, null, 2))}
            variant="ghost"
          >
            Format
          </Button>
        ) : null}
      </div>
      <div className="contents" onBlur={leave}>
      <LazyArea keepsDraft fallback={<div className="min-h-40 text-cms-subtle" role="status">Loading code editor…</div>}>
        <CodeEditor
          describedBy={(description ? id + "-help " : "") + id + "-status"}
          id={id}
          invalid={!result.ok}
          jsonLd
          labelledBy={id + "-label"}
          onChange={change}
          placeholder={SCHEMA_PLACEHOLDER}
          readOnly={readOnly}
          required={required}
          value={value}
        />
      </LazyArea>
      </div>
      {!readOnly ? <span className="text-ui text-cms-subtle">Ctrl + Space for suggestions · Tab to indent · Esc then Tab to leave the editor</span> : null}
    </FormField>
  );
}
