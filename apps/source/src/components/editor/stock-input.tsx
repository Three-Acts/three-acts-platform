import { useState } from "react";
import type { CmsRecordValue } from "../../cms/types";
import { Input } from "../atoms";
import { useNumberText } from "../atoms/use-number-text";

type StockInputProps = { onValueChange: (value: CmsRecordValue) => void; required?: boolean; value: number | string };
type Count = number | string | null;

/** A stock count goes live as it is saved, so it is passed on when the field is left and never half typed. */
export function StockInput({ onValueChange, required, value }: StockInputProps) {
  const [typed, setTyped] = useState<{ count: Count; over: Count } | null>(null);
  const text = useNumberText(typed ? typed.count : value, (count) => setTyped({ count, over: typed ? typed.over : value }));
  const keep = () => {
    text.onBlur();
    if (!typed) return;
    setTyped(null);
    // Units that sold while it was typed are taken off, as they are from any other save.
    const sold = Number(typed.over) - Number(value) || 0;
    onValueChange(typeof typed.count === "number" ? Math.max(0, typed.count - sold) : typed.count);
  };
  return (
    <Input
      className="tabular-nums"
      required={required}
      {...text}
      onBlur={keep}
      onKeyDown={(event) => {
        if (event.key === "Enter" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s")) keep();
        else text.onKeyDown(event);
      }}
    />
  );
}
