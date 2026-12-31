import { isInventoryCount } from "@three-acts/sdk/commerce";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { stockChanged } from "../../lib/stock-changed";
import type { CmsRecordValue } from "../../cms/types";
import { Input, useToast } from "../atoms";
import { useNumberText } from "../atoms/use-number-text";

type StockInputProps = { onValueChange: (value: CmsRecordValue) => void; required?: boolean; value: number | string };
type Count = number | string | null;

/** A stock count goes live as it is saved, so it is passed on when the field is left and never half typed. */
export function StockInput({ onValueChange, required, value }: StockInputProps) {
  const toast = useToast();
  const [typed, setTyped] = useState<{ count: Count; over: Count } | null>(null);
  const text = useNumberText(typed ? typed.count : value, (count) => setTyped({ count, over: typed ? typed.over : value }));
  const keep = () => {
    text.onBlur();
    if (!typed) return;
    setTyped(null);
    // An emptied field says nothing about the count.
    if (typed.count === null) return;
    // Units that sold while it was typed are taken off, as they are from any other save.
    const sold = Number(typed.over) - Number(value) || 0;
    // Anything that isn't a count goes on as typed, to be refused with the reason.
    const count = isInventoryCount(typed.count) ? Math.max(0, typed.count - sold) : typed.count;
    if (count !== typed.count) toast.push(stockChanged(Number(typed.count), Number(count)));
    onValueChange(count);
  };
  const keepLatest = useRef(keep);
  useLayoutEffect(() => { keepLatest.current = keep; });
  const pending = typed !== null;
  // The count isn't part of the item yet, so ask before the page is closed or reloaded.
  useEffect(() => {
    if (!pending) return;
    const ask = (event: BeforeUnloadEvent) => {
      flushSync(() => keepLatest.current());
      event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [pending]);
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
