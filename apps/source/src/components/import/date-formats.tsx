import { WarningCircleIcon } from "@phosphor-icons/react";
import type { DateOrder } from "@three-acts/authoring/cms";
import type { ReactNode } from "react";
import { cn } from "../../lib/class-names";
import { dateInOrder, type ImportDateColumn } from "../../lib/import-dates";
import { plural } from "../../lib/plural";
import { RadioOption } from "./radio-option";

type Props = {
  /** Someone tried to import without answering. */
  asked: boolean;
  columns: readonly ImportDateColumn[];
  disabled: boolean;
  id: string;
  timeZone: string;
  /** Offered when the file has to be corrected. */
  replaceFile: ReactNode;
  onChoose: (header: string, order: DateOrder) => void;
};

const names: Record<DateOrder, string> = { "day-first": "Day first", "month-first": "Month first", "year-first": "Year first" };

/**
 * Asks how the dates in each column are written, with one of the file's own
 * dates read each way. A file whose dates can only be read one way comes with
 * that answer and says which date gave it. Files without such dates show nothing.
 */
export function DateFormats({ asked, columns, disabled, id, onChoose, replaceFile, timeZone }: Props) {
  if (!columns.length) return null;
  return (
    <div className="grid border-b border-cms-line bg-cms-surface" id={id}>
      {columns.map((column) => (
        <fieldset
          aria-describedby={`${id}-${column.fieldKey}`}
          className={cn("m-0 grid min-w-0 gap-1.5 border-0 border-l-2 p-3 pl-2.5", asked && !column.order ? "border-cms-danger" : "border-transparent")}
          data-undecided={column.order ? undefined : ""}
          key={column.header}
        >
          <legend className="float-left mb-0 w-full min-w-0 break-words p-0 font-medium text-cms-text">{column.clash ? `The dates in “${column.header}” are written in two ways` : `How are the dates in “${column.header}” written?`}</legend>
          <p className={cn("m-0 clear-both flex items-start gap-1", asked && !column.order ? "text-cms-danger" : "text-cms-muted")} id={`${id}-${column.fieldKey}`} role="status">
            {column.order && !column.clash ? null : <WarningCircleIcon aria-hidden="true" className="mt-0.5 shrink-0 text-cms-danger" size={13} />}
            <span className="min-w-0">{advice(column)}</span>
          </p>
          {column.clash ? <>
            <div className="py-1">{replaceFile}</div>
            <p className="m-0 mt-1.5 text-cms-muted">Or import this file anyway. Some dates may come out wrong. Read every date as:</p>
          </> : null}
          <div className="grid gap-0.5">
            {column.orders.map((order) => (
              <RadioOption
                checked={column.order === order}
                disabled={disabled}
                key={order}
                label={<span className="flex min-w-0 flex-wrap gap-x-2">
                  <span className="w-20 shrink-0">{names[order]}</span>
                  <span className="text-cms-muted">{example(column, order, timeZone)}</span>
                </span>}
                name={`${id}-${column.header}`}
                onSelect={() => onChoose(column.header, order)}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function example({ sample, unread }: ImportDateColumn, order: DateOrder, timeZone: string) {
  const date = dateInOrder(sample, order, timeZone);
  const wrong = unread[order] ? ` · ${plural(unread[order], "date")} can’t be read` : "";
  return `${date ? `${sample} is ${date}` : `${sample} isn’t a date this way`}${wrong}`;
}

function advice({ clash, open, order, proof }: ImportDateColumn) {
  if (clash) {
    const [one, other] = clash.map(({ order: way, row, value }) => `${value} in row ${row} is ${names[way].toLowerCase()}`);
    const fix = "Make them the same in your spreadsheet, then replace the file.";
    if (order && open) return `You chose ${names[order].toLowerCase()}, but ${plural(open, "date")} could be read either way and may import as the wrong day. ${fix}`;
    return `${one && other ? `${one}, but ${other}. ` : ""}${fix}`;
  }
  if (proof) return `Already chosen, because ${proof.value} in row ${proof.row} can only be ${names[order!].toLowerCase()}.`;
  return order ? `This column is read ${names[order].toLowerCase()}. You can change it until you import.` : "They could be read either way. Choose the line that’s right for your file.";
}
