import { useState } from "react";
import { ANALYTICS_REPORTS, type ReportColumn } from "@three-acts/sdk/analytics";
import { keepChoice, readChoice } from "../../lib/stored-choice";

const STORAGE_KEY = "three-acts:analytics-tiles:v1";
export const MEASURES: readonly ReportColumn[] = ANALYTICS_REPORTS.overview.columns.slice(1);
/** More would leave each number too little room. */
export const MOST_TILES = 6;

/** The numbers over the chart, in the order of `MEASURES`. There is always at least one. */
export function useTiles() {
  const [tiles, setTiles] = useState<string[]>(() => {
    const { shown } = readChoice<{ shown: string[] }>(STORAGE_KEY);
    const known = Array.isArray(shown) ? MEASURES.filter(({ key }) => shown.includes(key)) : [];
    return (known.length ? known : MEASURES.filter((column) => !column.hidden)).slice(0, MOST_TILES).map(({ key }) => key);
  });
  function toggle(key: string) {
    const next = tiles.includes(key) ? tiles.filter((item) => item !== key) : [...tiles, key];
    if (!next.length || next.length > MOST_TILES) return;
    setTiles(next);
    keepChoice(STORAGE_KEY, { shown: next });
  }
  return { tiles, toggle };
}
