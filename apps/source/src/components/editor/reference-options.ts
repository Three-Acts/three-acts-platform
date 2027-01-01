import { namedBy, type CmsCollection, type CmsRecord } from "../../cms/types";

/** What a reference to this record stores. One that `follows` its record holds the name the record has on the website. */
export function referenceValue(record: CmsRecord, valueField?: string, follows = false): string {
  if (!valueField || valueField === "$id") return record.id;
  return follows ? namedBy(record, valueField) : String(record.values[valueField] ?? "");
}

/** Keep the wire value intact while presenting the target record's name. */
export function referenceOptions(collection: CmsCollection, records: CmsRecord[], valueField?: string, follows = false) {
  const seen = new Set<string>();
  const options: Array<{ label: string; value: string }> = [];

  for (const record of records) {
    const value = referenceValue(record, valueField, follows);
    if (!value.trim() || seen.has(value)) continue;
    seen.add(value);
    const title = record.values[collection.titleField ?? "name"];
    options.push({ value, label: String(title || value) });
  }

  return options.sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}
