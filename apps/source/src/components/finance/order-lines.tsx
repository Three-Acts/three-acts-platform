import { useId, type ReactNode } from "react";
import type { OrderLine } from "../../lib/order-editor";
import { formatCellMoney } from "../../lib/table-values";
import { FormField } from "../atoms";

/** What was bought, as read from checkout's record of it. */
export function OrderLines({ label, lines }: { label: ReactNode; lines: OrderLine[] }) {
  const labelId = useId();
  return (
    <FormField label={label} labelId={labelId}>
      <ul aria-labelledby={labelId} className="m-0 list-none divide-y divide-cms-line rounded-cms border border-cms-line p-0">
        {lines.map(({ currency, lineTotal, quantity, sku, title, unitPrice }, index) => (
          <li className="flex items-baseline gap-3 px-2.5 py-2" key={index}>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="wrap-anywhere text-cms-text">{title}</span>
              {sku ? <span className="truncate text-micro text-cms-subtle">{sku}</span> : null}
            </span>
            <span className="shrink-0 tabular-nums text-cms-muted">{quantity} × {formatCellMoney(unitPrice, currency)}</span>
            <span className="min-w-20 shrink-0 text-right tabular-nums text-cms-text">{formatCellMoney(lineTotal, currency)}</span>
          </li>
        ))}
      </ul>
    </FormField>
  );
}
