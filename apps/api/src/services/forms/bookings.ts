import { createHash } from "node:crypto";
import {
  formatBooking, formatClock, formatDay, isCustomFormId, localNow, parseBooking, placeBooking, validateConfiguredSubmission,
  type AddBookingRequest, type Availability, type Booking, type BookingAvailability, type BookingPlacement, type BusyTime, type ChangeBookingRequest
} from "../../contracts/forms/index.js";
import type { CmsRecord, CmsRecordValue } from "../../domains/cms-schema/index.js";
import { capturePlan } from "../automation/config.js";
import { escapeHtml, sendSiteEmail } from "../email.js";
import { ApiError } from "../http.js";
import { consumeSiteBudget } from "../request-limit.js";
import { currentSite, requestScope, sharedCms } from "../workspaces.js";
import { bookingForms, definedFormIds, isObject, requireFormDefinition } from "./definitions.js";
import type { AnswerSnapshot } from "./open-forms.js";
import { bookingRpc, sharedSubmissions } from "./shared-submissions.js";

/** A site that hasn't chosen one is on UTC. Source saves the editor's own with the first form that takes bookings. */
const siteTimeZone = () => currentSite()?.forms?.timeZone ?? "UTC";
export const siteNow = () => localNow(siteTimeZone());

/** What Source needs to show bookings. Everyone who reads the inbox gets it. */
export function bookingSettings() {
  if (!sharedCms()) return {};
  try {
    const forms = bookingForms();
    return forms.length ? { bookings: { timeZone: siteTimeZone(), forms } } : {};
  } catch (error) {
    // A definition that can't be read already leaves the forms without names. The messages stay available.
    if (error instanceof ApiError && error.code === "forms_unconfigured") return {};
    throw error;
  }
}

/** Taken time is given as numbers, never whose it is. */
export async function readAvailability(form: unknown): Promise<BookingAvailability> {
  const { availability, id } = requireFormDefinition(form);
  if (!availability || !sharedCms()) throw new ApiError(404, "form_not_found", "This form doesn't take bookings.");
  const now = siteNow();
  return { availability, timeZone: siteTimeZone(), now, busy: await bookingRpc<BusyTime[]>("busy", { form: id, from: now }) };
}

/** Checks a time against the form's rules. The database then checks it against everyone else's. */
export function requirePlacement(availability: Availability, booking: unknown, staff = false): BookingPlacement {
  if (!sharedCms()) throw new ApiError(503, "bookings_unavailable", "This website can't take bookings yet.");
  const placed = placeBooking(availability, booking, siteNow(), staff);
  if (!placed.ok) throw new ApiError(400, "validation_error", placed.message, { [`booking.${placed.field}`]: placed.message });
  return placed.value;
}

function full(): never {
  throw new ApiError(409, "booking_full", "This time has just been taken. Choose another one.");
}

type BookingResult = { result: "created" | "saved" | "duplicate" | "conflict" | "full" | "missing"; record?: CmsRecord };
type NewBooking = { id: string; receipt: string; values: Record<string, CmsRecordValue>; placement: BookingPlacement; staff?: boolean };

/** Stores the answers and takes the time together, or neither. */
export async function storeBooking({ id, placement, receipt, staff, values }: NewBooking): Promise<BookingResult> {
  const now = new Date().toISOString();
  const record: CmsRecord = {
    id, publishStatus: "not_published", createdAt: now, modifiedAt: now, liveValues: null,
    values: { ...values, submissionId: receipt, submittedAt: now, booking: JSON.stringify(placement.booking) }
  };
  const routes = staff ? undefined : capturePlan(requestScope(), "form.submitted", values.form);
  const stored = await bookingRpc<BookingResult>(staff ? "add" : "book", {
    id, receipt, record, candidates: placement.candidates, defined: definedFormIds()
  }, routes);
  if (stored.result === "full") full();
  return stored;
}

const notice = { made: "Your booking is confirmed", moved: "Your booking has moved", cancelled: "Your booking is cancelled" } as const;

export function bookingLines(booking: Booking): { label: string; text: string }[] {
  const { end, item, people, service, start, type } = booking;
  const days = type === "multi-day";
  return [
    ...(service ? [{ label: "Service", text: service.label }] : []),
    ...(item ? [{ label: "Booked", text: item.label }] : []),
    ...(days ? [
      { label: "From", text: `${formatDay(start, true)}, ${formatClock(start)}` },
      { label: "To", text: `${formatDay(end, true)}, ${formatClock(end)}` }
    ] : [
      { label: "Date", text: formatDay(start, true) },
      { label: "Time", text: `${formatClock(start)} to ${formatClock(end)}` }
    ]),
    ...(people ? [{ label: "People", text: String(people) }] : [])
  ];
}

/** Emails to visitors per website in 10 minutes. Anyone can type someone else's address into a form. */
const VISITOR_EMAIL_BUDGET = 60;

/** Tells the person who booked. The booking stands whether or not the email can be sent. */
export async function notifyVisitor(change: keyof typeof notice, { values }: Pick<CmsRecord, "values">): Promise<void> {
  const email = String(values.email ?? "");
  const booking = parseBooking(values.booking);
  if (!email || !booking) return;
  try {
    if (!(await consumeSiteBudget("booking-email", "site", "*", VISITOR_EMAIL_BUDGET))) {
      console.warn("[bookings] Email allowance used. The booking is saved.");
      return;
    }
    const site = currentSite()?.name ?? "";
    const lines = bookingLines(booking);
    const heading = `${notice[change]}${site ? ` at ${site}` : ""}.`;
    const result = await sendSiteEmail({
      to: email,
      subject: `${notice[change]}: ${formatBooking(booking)}`,
      text: [heading, lines.map(({ label, text }) => `${label}: ${text}`).join("\n")].join("\n\n"),
      html: `<p>${escapeHtml(heading)}</p><p>${lines.map(({ label, text }) => `<strong>${escapeHtml(label)}</strong>: ${escapeHtml(text)}`).join("<br>")}</p>`
    });
    if (result === "email") return;
  } catch {
    // Provider details may contain the visitor's address.
  }
  console.warn("[bookings] Could not email the visitor. The booking is saved.");
}

/** A booking made by phone or at the desk. */
export async function addBooking(input: unknown): Promise<CmsRecord> {
  if (!isObject(input) || !isCustomFormId(input.form) || Object.keys(input).some((key) => !["id", "form", "name", "email", "fields", "booking"].includes(key))) {
    throw new ApiError(400, "validation_error", "Choose a form that takes bookings.");
  }
  const { booking, email = "", fields, form, id: supplied, name } = input as AddBookingRequest;
  if (supplied !== undefined && !(typeof supplied === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(supplied))) {
    throw new ApiError(400, "invalid_key", "Use a UUID v4 for the booking.");
  }
  const definition = requireFormDefinition(form);
  if (!definition.availability) throw new ApiError(400, "validation_error", "This form doesn't take bookings.");
  // The person at the desk may not have an email address or every answer.
  const lenient = { ...definition, fields: definition.fields.map((field) => ({ ...field, required: false })) };
  const checked = validateConfiguredSubmission(lenient, {
    form, revision: definition.revision, name, email: email || "none@example.com", fields: fields ?? {}, booking
  });
  if (!checked.ok) throw new ApiError(400, "validation_error", Object.values(checked.errors)[0], checked.errors);
  const placement = requirePlacement(definition.availability, booking, true);
  const id = supplied?.toLowerCase() ?? crypto.randomUUID();
  // The same booking sent again has the same receipt. Another booking under a used id is refused.
  const receipt = `sub_${supplied ? createHash("sha256").update(JSON.stringify([id, form, name, email, fields, booking])).digest("hex").slice(0, 32) : id}`;
  const snapshot: AnswerSnapshot = { formLabel: definition.label, fields: checked.value.answers };
  const { record, result } = await storeBooking({
    id, receipt, placement, staff: true,
    values: {
      form, formRevision: definition.revision, submittedBy: checked.value.name ?? "", email: email ? checked.value.email : "",
      customFields: JSON.stringify(snapshot), unread: "", analytics: "desk"
    }
  });
  if (result === "conflict") throw new ApiError(409, "booking_exists", "This booking was already added with other details. Check the calendar.");
  const earlier = result === "duplicate" ? await sharedSubmissions.get(id) : null;
  if (earlier) return earlier;
  if (!record) throw new ApiError(503, "forms_unavailable", "The booking could not be saved. Try again in a few minutes.");
  await notifyVisitor("made", record);
  return record;
}

export async function changeBooking(id: string, input: unknown): Promise<CmsRecord> {
  const gone = () => new ApiError(404, "not_found", "This booking no longer exists. It may have been cancelled or deleted.");
  const { action } = (isObject(input) ? input : {}) as Partial<ChangeBookingRequest>;
  if (action !== "move" && action !== "cancel") throw new ApiError(400, "validation_error", "Move or cancel the booking.");
  let change: object = { id };
  if (action === "move") {
    const record = await sharedSubmissions.get(id);
    if (!record || !parseBooking(record.values.booking)) throw gone();
    const { availability } = requireFormDefinition(record.values.form);
    if (!availability) throw new ApiError(400, "validation_error", "This form no longer takes bookings.");
    change = { id, expected: record.modifiedAt, ...requirePlacement(availability, (input as { booking?: unknown }).booking, true) };
  }
  const { record, result } = await bookingRpc<BookingResult>(action, change);
  if (result === "full") full();
  if (!record) throw gone();
  await notifyVisitor(action === "move" ? "moved" : "cancelled", record);
  return record;
}
