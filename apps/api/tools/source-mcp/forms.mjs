import { z } from "zod";
import { cms, confirm, id, site } from "./client.mjs";

const form = z.string().max(48).regex(/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/);
const when = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/);
const booking = z.strictObject({
  start: when.describe("The website's own clock, such as 2027-02-01T18:00. A stay with fixed times takes only a day."),
  end: when.optional().describe("For a reservation that lasts longer than usual, and for every stay."),
  people: z.int().positive().optional(), item: z.string().max(40).optional(), service: z.string().max(40).optional()
});
const bookingHelp = "Which parts it needs depends on the form: service for appointments, people for sessions and for items with a group size, item and end for stays.";

export function forms({ request, read, create, change }) {
  const settings = a => cms + "/agency/workspaces/" + a.workspace + "/sites/" + a.site + "/forms";
  read("get_form_settings", "Read a website's forms, who is emailed about them, its time zone and how many messages each form has. Messages and bookings themselves are items of the collection form-submissions.", site,
    a => request(null, settings(a)));
  change("update_form_settings", "Save a website's forms, recipients or time zone, with the version from get_form_settings. A part left out keeps its value, and a part sent replaces the stored one as a whole. " +
    "A form is {id: \"custom-…\", label, fields: [{key, label, type: text | textarea | email | boolean | select, required, options: [{value, label}]}], enabled, availability}. Every form asks for a name and an email address by itself. " +
    "availability makes it take bookings: {type: appointments | reservations | sessions | multi-day, opens (days ahead), closes (minutes before), closed: [{date}], …}. " +
    "appointments adds services [{id, label, length}], atOnce and times. reservations adds items [{id, label, quantity, people: {min, max}}], length, maxLength and times. sessions adds times with slots. " +
    "multi-day adds items, minimum, and start and end or times. times are [{id, days: [1-7, Monday is 1], from: \"09:00\", to: \"17:00\"}], and lengths are minutes. " +
    "recipients is {default: [emails], forms: {formId: [emails]}}. Takes effect immediately. A form with messages can't be removed.",
    { ...site, expectedVersion: z.int().nonnegative(), definitions: z.array(z.record(z.string(), z.unknown())).max(16).optional(),
      recipients: z.strictObject({ default: z.array(z.email()).max(5), forms: z.record(z.string(), z.array(z.email()).max(5)) }).optional(),
      timeZone: z.string().max(64).optional().describe("Where the business is, such as Africa/Johannesburg."), ...confirm },
    a => request(null, settings(a), "PATCH", { expectedVersion: a.expectedVersion, definitions: a.definitions, recipients: a.recipients, timeZone: a.timeZone }));
  change("mark_submission", "Mark a form message as read, as spam or as not spam. Spam leaves the counts and reports. A booking must be cancelled before it can be spam.",
    { ...site, recordId: id, as: z.enum(["mark-read", "spam", "not-spam"]) },
    a => request(a, cms + "/collections/form-submissions/records/" + a.recordId, "POST", { action: a.as }));

  read("get_booking_availability", "Read a booking form's rules, the website's current time and the time that is taken, without whose it is. Visitors can read the same.",
    { ...site, form }, a => request(a, "/api/forms/availability", "GET", undefined, { form: a.form }));
  create("add_booking", "Add a booking made by phone or at the desk. Read get_booking_availability first. " + bookingHelp + " With an email address, the person gets a confirmation.",
    { ...site, form, name: z.string().trim().min(1).max(200), email: z.email().optional(),
      fields: z.record(z.string(), z.union([z.string(), z.boolean()])).optional().describe("Answers to the form's own fields, by key."), booking,
      id: z.uuidv4().optional().describe("Send the same one when retrying, so the booking is never made twice."), ...confirm },
    a => request(a, cms + "/bookings", "POST", { id: a.id, form: a.form, name: a.name, email: a.email, fields: a.fields ?? {}, booking: a.booking }));
  change("move_booking", "Move a booking to another time. " + bookingHelp + " The person who booked is emailed.",
    { ...site, recordId: id, booking, ...confirm }, a => request(a, cms + "/bookings/" + a.recordId, "POST", { action: "move", booking: a.booking }));
  change("cancel_booking", "Cancel a booking, which frees its time. It can't be undone. The person who booked is emailed.",
    { ...site, recordId: id, ...confirm }, a => request(a, cms + "/bookings/" + a.recordId, "POST", { action: "cancel" }));
}
