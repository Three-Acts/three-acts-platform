import type { Availability } from "@three-acts/sdk/forms";
import type { Booked } from "../../lib/bookings";
import type { FieldDraft } from "../../lib/field-drafts";
import { Button, Checkbox, FormField, Input, Select, Textarea } from "../atoms";
import { BookingPreview } from "./booking-preview";

const nothing = () => {};

function Control({ label, options, type }: Pick<FieldDraft, "label" | "options" | "type">) {
  switch (type) {
    case "textarea": return <Textarea className="resize-none" rows={3} />;
    case "file": return <Button>Choose a file</Button>;
    case "select": return (
      <Select
        ariaLabel={label}
        onValueChange={nothing}
        size="sm"
        options={[{ value: "", label: "Choose one", placeholder: true }, ...(options ?? []).filter((option) => option.label.trim()).map((option, index) => ({ label: option.label, value: String(index) }))]}
        value=""
      />
    );
    default: return <Input />;
  }
}

/** The form a visitor fills in, drawn from its questions as they are now. */
export function FormPreview({ availability, booked, emailRequired, now, questions }: { availability?: Availability; booked: readonly Booked[]; emailRequired: boolean; now: string; questions: FieldDraft[] }) {
  return (
    <div className="p-3">
      <FormField label="Name" required={availability !== undefined}><Input /></FormField>
      <FormField label="Email" required={emailRequired}><Input /></FormField>
      {availability ? <BookingPreview availability={availability} booked={booked} now={now} /> : null}
      {questions.map((question) => {
        const label = question.label.trim() || "Question";
        if (question.type !== "boolean") return <FormField key={question.uid} label={label} required={question.required}><Control label={label} options={question.options} type={question.type} /></FormField>;
        return (
          <div className="mb-4 flex items-center gap-2 text-ui text-cms-text" key={question.uid}>
            <Checkbox ariaLabel={label} checked={false} onChange={nothing} />
            <span className="min-w-0 wrap-anywhere">{label}{question.required ? <span className="text-cms-danger"> *</span> : null}</span>
          </div>
        );
      })}
      <Button variant="primary">{availability ? "Book" : "Send"}</Button>
    </div>
  );
}
