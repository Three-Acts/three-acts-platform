import { useMemo, useState } from "react";
import type { CmsCollectionSummary } from "../cms/types";
import { keepChoice, readChoice } from "../lib/stored-choice";
import { tableColumnChoices, tableColumns } from "../lib/table-values";

const STORAGE_KEY = "three-acts:table-columns:v1";
/** Only what someone changed, so a column added to the usual ones later still shows. */
type Changed = Record<string, boolean>;

/**
 * A collection's table columns: the usual ones until someone shows or hides some, kept in this browser.
 * `id` is for a table that shows only part of a collection, such as one form.
 */
export function useTableColumns(collection: CmsCollectionSummary, id = collection.id) {
  const [changed, setChanged] = useState<Changed>(() => readChoice<Record<string, Changed>>(STORAGE_KEY)[id] ?? {});
  const choices = useMemo(() => tableColumnChoices(collection), [collection]);
  const usual = useMemo(() => new Set(tableColumns(collection).map(({ key }) => key)), [collection]);
  const columns = useMemo(() => choices.filter(({ key }, index) => !index || (changed[key] ?? usual.has(key))), [changed, choices, usual]);
  const hidden = useMemo(() => choices.filter((column) => !columns.includes(column)).map(({ key }) => key), [choices, columns]);
  function toggle(key: string) {
    const next = { ...changed, [key]: hidden.includes(key) };
    if (next[key] === usual.has(key)) delete next[key];
    setChanged(next);
    keepChoice(STORAGE_KEY, { ...readChoice(STORAGE_KEY), [id]: next });
  }
  return { choices, columns, hidden, toggle };
}
