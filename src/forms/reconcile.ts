import type { FormDefinition, FormFieldDefinition, FormFieldValue } from "./models.js";

type Answers = Record<string, FormFieldValue>;

function compatible(before: FormFieldDefinition, after: FormFieldDefinition, value: FormFieldValue) {
  if (before.type !== after.type) return false;
  // A new question or choice can change the meaning of a prior selection.
  if (before.type === "boolean") return before.label === after.label;
  if (before.type === "select" && after.type === "select") {
    const option = before.options.find((choice) => choice.value === value);
    return before.label === after.label && option && after.options.some((choice) =>
      choice.value === value && choice.label === option.label);
  }
  return true;
}

/** Keep compatible draft values for review. Never send removed values with the new revision. */
export function reconcileConfiguredFields(previous: FormDefinition, next: FormDefinition, draft: Answers) {
  const fields: Answers = {};
  const removed: Answers = {};
  for (const [key, value] of Object.entries(draft)) {
    const before = previous.fields.find((field) => field.key === key);
    const after = next.fields.find((field) => field.key === key);
    if (previous.id === next.id && before && after && compatible(before, after, value)) {
      fields[key] = value;
    } else if (value !== "" && value !== false) {
      removed[key] = value;
    }
  }
  return { fields, removed };
}
