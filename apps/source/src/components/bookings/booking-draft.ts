import {
  asksPeople, bookableItems, bookableTimes, bookingLengths, localDate, toLocal, toMinutes,
  type Availability, type Booking, type BookingContext, type BookingRequest
} from "@three-acts/sdk/forms";

/** What someone has chosen so far for a booking. */
export type BookingDraft = { service?: string; people?: number; item?: string; date?: string; start?: string; end?: string; length?: number };

/** Where a new booking starts: with what there is only one of. */
export function newDraft(availability: Availability, start?: string): BookingDraft {
  return {
    ...(start ? { start, date: localDate(start) } : {}),
    ...(asksPeople(availability) ? { people: 1 } : {}),
    ...(availability.type === "appointments" && availability.services.length === 1 ? { service: availability.services[0].id } : {}),
    ...(availability.type === "reservations" ? { length: availability.length } : {})
  };
}

/** Keeps everything about a booking except when it is. */
export function moveDraft(availability: Availability, booking: Booking): BookingDraft {
  const length = toMinutes(booking.end) - toMinutes(booking.start);
  const people = booking.people ?? (asksPeople(availability) ? 1 : undefined);
  return {
    ...(availability.type === "appointments" && availability.services.some(({ id }) => id === booking.service?.id) ? { service: booking.service!.id } : {}),
    ...(availability.type !== "appointments" && people !== undefined ? { people } : {}),
    ...("items" in availability && availability.items.some(({ id }) => id === booking.item?.id) ? { item: booking.item!.id } : {}),
    ...(availability.type === "reservations" ? { length: bookingLengths(availability).includes(length) ? length : availability.length } : {})
  };
}

/** Free times on the chosen day. */
export function freeTimes(availability: Availability, { date, item, length, people, service }: BookingDraft, context: BookingContext) {
  if (!date || availability.type === "multi-day") return [];
  const chosen = availability.type === "reservations" && availability.chooseItem ? item : undefined;
  return bookableTimes(availability, { date, item: chosen, length, people, service }, context).filter(({ free }) => free);
}

export function freeItems(availability: Availability, { end, people, start }: BookingDraft, context: BookingContext) {
  if (availability.type !== "multi-day" || !start || !end) return [];
  return bookableItems(availability, { start, end, people }, context).filter(({ free }) => free);
}

/** What to send, or undefined while something is missing or has since been taken. */
export function bookingRequest(availability: Availability, draft: BookingDraft, context: BookingContext): BookingRequest | undefined {
  const { end, item, length, people, service, start } = draft;
  if (!start || (asksPeople(availability) && !people)) return undefined;
  const group = asksPeople(availability) ? { people } : {};
  if (availability.type === "multi-day") {
    return end && item && freeItems(availability, draft, context).some(({ id }) => id === item) ? { start, end, item, ...group } : undefined;
  }
  if (!freeTimes(availability, { ...draft, date: localDate(start) }, context).some((time) => time.start === start)) return undefined;
  if (availability.type === "sessions") return { start, ...group };
  if (availability.type === "appointments") return service ? { start, service } : undefined;
  if (availability.chooseItem && !item) return undefined;
  return { start, end: toLocal(toMinutes(start) + (length ?? availability.length)), ...group, ...(availability.chooseItem ? { item } : {}) };
}
