import { useCallback, useEffect, useRef } from "react";
import { useToast } from "../atoms";

/**
 * Confirms a change with a toast that can undo it. `settled` names what the
 * change left behind. The toast goes once that is anything else, or the field
 * closes, so its message stays true. Null while there is nothing to undo.
 */
export function useUndoToast(settled: string | null) {
  const toast = useToast();
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (settled === null) return;
    return () => {
      const id = shown.current;
      shown.current = null;
      // Base UI's toast manager flushes synchronously, which React rejects inside an effect body.
      if (id) window.setTimeout(() => toast.dismiss(id), 0);
    };
  }, [settled, toast]);
  return useCallback((title: string, description: string, undo: () => void) => {
    shown.current = toast.push({ tone: "success", title, description, duration: 10_000, actions: [{ label: "Undo", onClick: undo }] });
  }, [toast]);
}
