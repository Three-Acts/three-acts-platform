import {
  addDays, busyTime, localNow, parseBooking, placeBooking, takeFirstFree, toLocal, toMinutes, weekday,
  type AddBookingRequest, type Availability, type Booking, type BookingRequest, type ChangeBookingRequest
} from "@three-acts/sdk/forms";
import type { SiteFormDefinition } from "./site-forms";
import { CmsError, type CmsCollectionSummary, type CmsRecord, type CmsRecordValue } from "./types";

const phone = { key: "phone", label: "Phone", type: "text" as const };
const notes = { key: "notes", label: "Notes", type: "textarea" as const };
const rules = { closed: [], opens: 60, closes: 120 };
const workWeek = [2, 3, 4, 5, 6];

/** One form for each kind of booking. */
export const sampleBookingForms: SiteFormDefinition[] = [
  {
    id: "custom-tasting-booking", label: "Tasting booking", fields: [phone, notes],
    availability: {
      type: "sessions", ...rules,
      times: [
        { id: "wednesday-evening", days: [3], from: "18:00", to: "19:30", slots: 12 },
        { id: "saturday-morning", days: [6], from: "10:00", to: "11:30", slots: 12 },
        { id: "saturday-afternoon", days: [6], from: "14:00", to: "15:30", slots: 12 }
      ]
    }
  },
  {
    id: "custom-salon-booking", label: "Salon booking", fields: [phone, notes],
    availability: {
      type: "appointments", ...rules, atOnce: 3,
      services: [{ id: "cut", label: "Cut", length: 45 }, { id: "colour", label: "Colour", length: 120, break: 15 }],
      times: [{ id: "week", days: workWeek, from: "09:00", to: "17:00" }]
    }
  },
  {
    id: "custom-table-booking", label: "Table booking", fields: [phone, notes],
    availability: {
      type: "reservations", ...rules, length: 90, maxLength: 180,
      items: [
        { id: "table-two", label: "Table for two", quantity: 4, people: { min: 1, max: 2 } },
        { id: "table-four", label: "Table for four", quantity: 3, people: { min: 3, max: 4 } }
      ],
      times: [{ id: "lunch", days: workWeek, from: "12:00", to: "15:00" }, { id: "dinner", days: workWeek, from: "18:00", to: "22:00" }]
    }
  },
  {
    id: "custom-guesthouse-stay", label: "Guesthouse stay", fields: [phone, notes],
    availability: {
      type: "multi-day", ...rules, opens: 365, closes: 1440, minimum: 1, start: "14:00", end: "10:00",
      items: [
        { id: "double-room", label: "Double room", quantity: 3, people: { min: 1, max: 2 } },
        { id: "family-room", label: "Family room", quantity: 1, people: { min: 2, max: 4 } }
      ]
    }
  }
];

type Guest = [name: string, phone?: string, notes?: string];
const guests: Guest[] = [
  ["Lindiwe Khumalo", "083 555 0142", "One of us is pregnant, is there decaf?"], ["Themba Mthembu", "072 555 0118"], ["Claire Adams", "", "Birthday present for my dad"],
  ["Sipho Dlamini", "082 555 0163"], ["Priya Naidoo", "084 555 0127"], ["Anele Mbeki", "073 555 0190", "Can we sit together?"], ["Rob Visser"],
  ["Farah Khan", "081 555 0155", "Lactose intolerant"], ["Grace Moyo"], ["Gugu Mabaso", "079 555 0136"], ["Dean Petersen", "", "First time tasting"],
  ["Ntombi Sithole", "083 555 0171"], ["Luca Romano"], ["Ruan Pretorius", "082 555 0109"], ["Ella Brandt", "", "Wheelchair access needed"],
  ["Tumi Radebe", "071 555 0184"], ["Peter Naidoo", "082 555 0131"], ["Zanele Khumalo"], ["Marco Bianchi", "074 555 0166"], ["Emma Fourie", "083 555 0112"],
  ["Kyle Jacobs"], ["Aisha Patel", "084 555 0177"], ["Nomsa Dube"], ["Ines Costa", "072 555 0159"]
];

/** Bookings around today, so that the calendar always has something in this week. */
export function sampleBookings(now = localNow("UTC")): Pick<CmsRecord, "id" | "createdAt" | "modifiedAt" | "publishStatus" | "values">[] {
  const monday = addDays(now, 1 - weekday(now));
  const day = (offset: number) => addDays(monday, offset);
  const made: Parameters<typeof submission>[0][] = [];
  const book = (form: string, guest: number, booking: Booking) => made.push({ form, guest, booking });

  const session = (offset: number, id: string, from: string, to: string, people: number[], first: number) => people.forEach((amount, index) =>
    book("custom-tasting-booking", first + index, { type: "sessions", start: `${day(offset)}T${from}`, end: `${day(offset)}T${to}`, people: amount, amount, resource: id, slots: 12 }));
  session(-2, "saturday-morning", "10:00", "11:30", [2, 2, 4], 18);
  session(2, "wednesday-evening", "18:00", "19:30", [4, 2, 2, 1], 0);
  session(5, "saturday-morning", "10:00", "11:30", [2, 4, 2, 2, 2], 4);
  session(5, "saturday-afternoon", "14:00", "15:30", [1, 2, 2], 9);
  session(9, "wednesday-evening", "18:00", "19:30", [2], 12);
  session(12, "saturday-morning", "10:00", "11:30", [2, 3], 13);

  const services = { cut: ["Cut", 45, 0], colour: ["Colour", 120, 15] } as const;
  const appointment = (offset: number, at: string, service: keyof typeof services, guest: number) => {
    const [label, length, pause] = services[service];
    const start = `${day(offset)}T${at}`;
    const end = toLocal(toMinutes(start) + length);
    book("custom-salon-booking", guest, { type: "appointments", start, end, ...(pause ? { until: toLocal(toMinutes(end) + pause) } : {}), resource: "", amount: 1, service: { id: service, label } });
  };
  appointment(1, "09:00", "cut", 0);
  appointment(1, "09:45", "cut", 1);
  appointment(1, "11:15", "cut", 22);
  appointment(1, "14:15", "colour", 2);
  appointment(1, "14:15", "cut", 3);
  appointment(2, "09:00", "cut", 4);
  appointment(2, "09:00", "colour", 15);
  appointment(2, "09:45", "cut", 16);
  appointment(2, "10:30", "cut", 17);
  appointment(2, "11:15", "cut", 18);
  appointment(2, "14:15", "cut", 19);
  appointment(3, "10:30", "cut", 5);
  appointment(3, "10:30", "cut", 6);
  appointment(3, "13:30", "cut", 20);
  appointment(5, "09:00", "cut", 7);
  appointment(5, "09:00", "colour", 8);
  appointment(5, "09:45", "cut", 9);
  appointment(5, "11:15", "cut", 10);
  appointment(5, "12:00", "cut", 23);

  const table = (offset: number, at: string, people: number, guest: number, length = 90) => {
    const start = `${day(offset)}T${at}`;
    const item = people > 2 ? { id: "table-four", label: "Table for four" } : { id: "table-two", label: "Table for two" };
    book("custom-table-booking", guest, { type: "reservations", start, end: toLocal(toMinutes(start) + length), people, amount: 1, resource: item.id, item });
  };
  table(1, "18:30", 2, 11);
  table(2, "12:00", 4, 12);
  table(2, "18:00", 2, 13);
  table(2, "18:30", 3, 14, 120);
  table(2, "19:00", 2, 15);
  table(4, "19:00", 4, 16);
  table(5, "12:30", 2, 17);
  table(5, "18:00", 4, 18, 120);
  table(5, "18:00", 2, 19);

  const stay = (from: number, to: number, item: "double-room" | "family-room", people: number, guest: number) =>
    book("custom-guesthouse-stay", guest, {
      type: "multi-day", start: `${day(from)}T14:00`, end: `${day(to)}T10:00`, people, amount: 1, resource: item, item: { id: item, label: item === "double-room" ? "Double room" : "Family room" }
    });
  stay(-2, 1, "double-room", 2, 4);
  stay(0, 3, "double-room", 1, 17);
  stay(1, 3, "double-room", 2, 20);
  stay(2, 5, "double-room", 2, 18);
  stay(2, 6, "family-room", 4, 21);
  stay(4, 8, "double-room", 2, 19);
  return made.map((entry, index) => submission(entry, index, now));
}

function submission({ booking, form, guest }: { form: string; guest: number; booking: Booking }, index: number, now: string) {
  const [name, phoneNumber = "", note = ""] = guests[guest % guests.length];
  // Each was sent some days before it starts, and never in the future.
  const earliest = Math.min(toMinutes(booking.start), toMinutes(now));
  const at = new Date((earliest - (index % 9 + 1) * 1440 - (index * 137) % 600) * 60_000).toISOString();
  const { fields, label } = sampleBookingForms.find(({ id }) => id === form)!;
  const given: Record<string, string> = { phone: phoneNumber, notes: note };
  return {
    id: `booking-${index + 1}`, createdAt: at, modifiedAt: at, publishStatus: "not_published" as const,
    values: {
      submittedBy: name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, form, submittedAt: at, unread: "", booking: JSON.stringify(booking),
      customFields: JSON.stringify({ formLabel: label, fields: fields.filter(({ key }) => given[key]).map(({ key, label: question }) => ({ key, label: question, value: given[key] })) })
    }
  };
}

type Options = {
  settings: () => { definitions: SiteFormDefinition[]; timeZone?: string };
  /** The live list: changes are made to it. */
  records: () => CmsRecord[];
};

/** The API's own booking rules, over the mock's records. */
export function createMockBookings({ records, settings }: Options) {
  const zone = () => settings().timeZone ?? "UTC";

  function take(form: string, availability: Availability, request: BookingRequest, without?: string): Booking {
    const placed = placeBooking(availability, request, localNow(zone()), true);
    if (!placed.ok) throw new CmsError("validation", placed.message);
    const busy = records().flatMap((record) => {
      const booking = record.id !== without && record.values.form === form ? parseBooking(record.values.booking) : null;
      return booking && booking.status !== "cancelled" ? [busyTime(booking)] : [];
    });
    const booking = takeFirstFree(placed.value, busy);
    if (!booking) throw new CmsError("conflict", "This time has just been taken. Choose another one.");
    return booking;
  }

  const definition = (form: CmsRecordValue | undefined) => {
    const found = settings().definitions.find(({ id }) => id === form);
    if (!found?.availability) throw new CmsError("validation", "This form doesn’t take bookings.");
    return { ...found, availability: found.availability };
  };

  return {
    summary(): Pick<CmsCollectionSummary, "bookings"> {
      const forms = settings().definitions.flatMap(({ availability, fields, id }) => availability ? [{ id, availability, fields }] : []);
      return forms.length ? { bookings: { timeZone: zone(), forms } as CmsCollectionSummary["bookings"] } : {};
    },

    add({ booking, email = "", fields, form, name }: AddBookingRequest): CmsRecord {
      const { availability, fields: questions, label } = definition(form);
      if (!name.trim()) throw new CmsError("validation", "Enter a name.");
      const taken = take(form, availability, booking);
      const at = new Date().toISOString();
      const answers = questions.flatMap(({ key, label: question, options }) => fields[key] === undefined || fields[key] === "" ? [] : [{
        key, label: question, value: fields[key], ...(options ? { optionLabel: options.find(({ value }) => value === fields[key])?.label ?? String(fields[key]) } : {})
      }]);
      const record: CmsRecord = {
        id: crypto.randomUUID(), createdAt: at, modifiedAt: at, publishStatus: "not_published",
        values: { submittedBy: name.trim(), email: email.trim(), form, submittedAt: at, unread: "", booking: JSON.stringify(taken), customFields: JSON.stringify({ formLabel: label, fields: answers }) }
      };
      records().unshift(record);
      return record;
    },

    change(recordId: string, change: ChangeBookingRequest): CmsRecord {
      const list = records();
      const index = list.findIndex(({ id }) => id === recordId);
      const record = list[index];
      const current = parseBooking(record?.values.booking);
      if (!record || !current || current.status === "cancelled") throw new CmsError("not_found", "This booking no longer exists. It may have been cancelled or deleted.");
      const next: Booking = change.action === "cancel" ? { ...current, status: "cancelled" }
        : take(String(record.values.form), definition(record.values.form).availability, change.booking, recordId);
      const saved = {
        ...record, values: { ...record.values, booking: JSON.stringify(next) },
        modifiedAt: new Date(Math.max(Date.now(), Date.parse(record.modifiedAt) + 1)).toISOString()
      };
      list[index] = saved;
      return saved;
    }
  };
}

