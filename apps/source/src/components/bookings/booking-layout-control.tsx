import { CalendarBlankIcon, TableIcon } from "@phosphor-icons/react";
import { SegmentedControl, SegmentedControlItem } from "../atoms";

export type BookingLayout = "table" | "calendar";

/** Switches a booking form between its table and its calendar. */
export function BookingLayoutControl({ onChange, value }: { onChange: (layout: BookingLayout) => void; value: BookingLayout }) {
  return (
    <SegmentedControl<BookingLayout> aria-label="Show bookings as" onValueChange={onChange} value={value}>
      <SegmentedControlItem icon={<TableIcon aria-hidden="true" size={14} />} label="Table" value="table" />
      <SegmentedControlItem icon={<CalendarBlankIcon aria-hidden="true" size={14} />} label="Calendar" value="calendar" />
    </SegmentedControl>
  );
}
