import { LANGUAGES } from "@three-acts/sdk/content";
import { useMemo } from "react";
import type { CmsField, CmsRecordValue } from "../../cms/types";
import { languageLabel, languagesIn } from "../../lib/languages";
import { FormField, Select } from "../atoms";
import { MultiPicker } from "../atoms/multi-picker";

// Varieties that a website may want to tell apart. The API also stores others.
const REGIONAL = "de-AT de-CH en-AU en-CA en-GB en-IE en-IN en-NZ en-US en-ZA es-AR es-CL es-CO es-MX fr-BE fr-CA fr-CH nl-BE pt-BR".split(" ");
const OFFERED = [...Object.keys(LANGUAGES), ...REGIONAL];

type LanguageControlProps = {
  error?: string;
  field: CmsField;
  onChange: (value: string) => void;
  /** The site's other setting of the two. A language is either the default or another one. */
  taken: CmsRecordValue | undefined;
  value: CmsRecordValue | undefined;
};

/** The site's default language, or its list of others, chosen by name. */
export function LanguageControl({ error, field, onChange, taken, value }: LanguageControlProps) {
  const chosen = languagesIn(value);
  const several = "format" in field && field.format === "locale-list";
  const key = `${languagesIn(taken).join()};${chosen.join()}`;
  const options = useMemo(() => {
    const [unavailable, own] = key.split(";").map((tags) => tags.split(",").filter(Boolean));
    return [...new Set([...OFFERED, ...own])]
      .filter((tag) => !unavailable.includes(tag))
      .map((tag) => ({ value: tag, label: languageLabel(tag) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [key]);
  return (
    <FormField description={field.helpText} error={error} label={field.label}>
      {several
        ? <MultiPicker noun={{ one: "language", many: "languages" }} onChange={(tags) => onChange(tags.join(", "))} options={options} value={chosen} />
        : <Select compactPopup onValueChange={onChange} options={options} value={chosen[0] ?? "en"} />}
    </FormField>
  );
}
