import { useEffect, useState } from "react";
import type { ChartAnnotation, ChartAnnotationInput } from "@three-acts/sdk/analytics";
import type { Days } from "../../cms/analytics";
import { useCmsConnection } from "../../cms/backend-context";

const touches = ({ from, to }: Days) => (annotation: ChartAnnotation) => annotation.from <= to && (annotation.to ?? annotation.from) >= from;

/** The notes on these days. They come from Google Analytics by themselves, so the chart never waits for them. */
export function useAnnotations({ from, to }: Days) {
  const { analytics } = useCmsConnection().backend;
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<{ items: ChartAnnotation[]; failed?: boolean }>({ items: [] });

  useEffect(() => {
    const controller = new AbortController();
    const settle = (next: typeof found) => { if (!controller.signal.aborted) setFound(next); };
    analytics?.annotations({ from, to }, controller.signal).then((items) => settle({ items }), () => settle({ items: [], failed: true }));
    return () => controller.abort();
  }, [analytics, attempt, from, to]);

  return {
    items: found.items.filter(touches({ from, to })),
    failed: found.failed,
    retry: () => setAttempt((count) => count + 1),
    async save(input: ChartAnnotationInput, id?: string) {
      const saved = await analytics!.saveAnnotation(input, id);
      setFound(({ items, ...rest }) => ({ ...rest, items: [...items.filter((item) => item.id !== saved.id), saved].sort((left, right) => left.from < right.from ? -1 : 1) }));
    },
    async remove(id: string) {
      await analytics!.deleteAnnotation(id);
      setFound(({ items, ...rest }) => ({ ...rest, items: items.filter((item) => item.id !== id) }));
    }
  };
}
