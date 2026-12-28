import { displayLocale } from "@three-acts/sdk/content";
import { useMemo } from "react";
import type { CmsField, CmsRecordValue } from "../../cms/types";
import { languageLabel } from "../../lib/languages";
import { FormField, Select } from "../atoms";
import { MultiPicker } from "../atoms/multi-picker";

// Any language the browser knows can be stored. These are the ones offered to choose from.
const COMMON = ("af am ar az bg bn bs ca cs cy da de de-AT de-CH el en en-AU en-CA en-GB en-IE en-IN en-NZ en-US en-ZA es es-AR es-CL es-CO es-MX et eu fa fi fil fr fr-BE fr-CA fr-CH "
  + "ga gl gu ha he hi hr hu hy id ig is it ja ka kk km kn ko lo lt lv mk ml mn mr ms mt my nb ne nl nl-BE nso pa pl pt pt-BR ro ru si sk sl so sq sr ss st sv sw ta te th tl tn tr ts uk ur uz ve vi xh yo zh-Hans zh-Hant zu").split(" ");

const tagsOf = (value: CmsRecordValue | undefined) => String(value ?? "").split(",").flatMap((tag) => displayLocale(tag) ?? []);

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
  const chosen = tagsOf(value);
  const several = "format" in field && field.format === "locale-list";
  const key = `${tagsOf(taken).join()};${chosen.join()}`;
  const options = useMemo(() => {
    const [unavailable, own] = key.split(";").map((tags) => tags.split(",").filter(Boolean));
    return [...new Set([...COMMON, ...own])]
      .filter((tag) => displayLocale(tag) && !unavailable.includes(tag))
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
