import type { BookingRequest } from "./bookings.js";
import type { CustomFormId, CustomFormSubmission, FormDefinition, FormFieldValue, FormSubmission, OpenFormSubmission } from "./models.js";

export const formsApiPaths = {
  submit: (): `/${string}` => "/forms/submit",
  builder: (): `/${string}` => "/cms/form-builder",
  brief: (recordId: string): `/${string}` => `/forms/brief/${encodeURIComponent(recordId)}`,
  availability: (id: CustomFormId): `/${string}` => `/forms/availability?form=${encodeURIComponent(id)}`,
  /** Staff add a booking here, and move or cancel one under its own ID. */
  bookings: (): `/${string}` => "/cms/bookings",
  booking: (recordId: string): `/${string}` => `/cms/bookings/${encodeURIComponent(recordId)}`,
  definition: (id: CustomFormId): `/${string}` => `/forms/definitions?form=${encodeURIComponent(id)}`
};

export type SubmitFormRequest = FormSubmission | CustomFormSubmission | OpenFormSubmission;

/** A booking someone made by phone or at the desk. The email address is optional. */
/** `id` is a UUID v4 the caller keeps for one booking: sending it again after a lost answer never books twice. */
export type AddBookingRequest = { id?: string; form: CustomFormId; name: string; email?: string; fields: Record<string, FormFieldValue>; booking: BookingRequest };
export type ChangeBookingRequest = { action: "move"; booking: BookingRequest } | { action: "cancel" };

export type ChoiceQuestion = { label: string; choices: string[]; required: boolean };
export type FormPublicationRequest = {
  id: CustomFormId;
  baseRevision: string;
  question: ChoiceQuestion;
};
export type FormPublicationResult = {
  current: FormDefinition;
  publishedRevision: string;
  alreadyPublished: boolean;
};

/** The same wording appears during review and on a rejected publish. */
export function choiceQuestionErrors({ label, choices }: ChoiceQuestion) {
  const valid = (text: string) =>
    typeof text === "string" && text.length <= 80 && !!text.trim() && !/[\p{Cc}\u2028\u2029]/u.test(text);
  const errors: { label?: string; choices?: string } = {};
  if (!valid(label)) errors.label = "Enter a question on one line, up to 80 characters.";
  if (!Array.isArray(choices) || choices.length < 1 || choices.length > 24) {
    errors.choices = "Enter 1 to 24 choices.";
  } else if (!choices.every(valid)) {
    errors.choices = "Give each choice a name up to 80 characters. Remove any blank lines.";
  } else if (new Set(choices.map((choice) => choice.trim().normalize().toLowerCase())).size !== choices.length) {
    errors.choices = "Use a different name for each choice.";
  }
  return errors;
}
