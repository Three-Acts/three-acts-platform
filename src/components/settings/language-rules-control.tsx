import { DEFAULT_LANGUAGE_RULE, LANGUAGE_RULES, readLanguageRules, usesCountry, type LanguageRule } from "@three-acts/sdk/content";
import type { CmsField, CmsRecordValue } from "../../cms/types";
import { countryName, countryOptions } from "../../lib/countries";
import { languageLabel } from "../../lib/languages";
import { FormField, Select } from "../atoms";
import { MultiPicker } from "../atoms/multi-picker";

type By = LanguageRule["by"];

/** `name` is the language in English, as the rest of the sentence is. */
const RULES: Record<By, { label: string; who: (name: string) => string }> = {
  browser: { label: "Browser language", who: (name) => `Visitors whose browser or device is set to ${name}.` },
  country: { label: "Country", who: () => "Everyone in these countries, whatever their browser is set to." },
  either: {
    label: "Browser language, then country",
    who: (name) => `Visitors whose browser is set to ${name}, plus anyone in these countries whose browser asks for none of your languages.`
  },
  both: { label: "Browser language and country", who: (name) => `Visitors in these countries whose browser is set to ${name}.` },
  never: { label: "Never automatically", who: () => "Only visitors who choose it or follow a link to it." }
};
const options = LANGUAGE_RULES.map((by) => ({ value: by, label: RULES[by].label }));

const inEnglish = new Intl.DisplayNames("en", { type: "language", languageDisplay: "standard" });

type LanguageRulesControlProps = {
  error?: string;
  field: CmsField;
  /** The site's other languages, in the order they are tried. */
  languages: readonly string[];
  onChange: (value: string) => void;
  value: CmsRecordValue | undefined;
};

/** Who the website opens in each of its other languages for, on their first visit. */
export function LanguageRulesControl({ error, field, languages, onChange, value }: LanguageRulesControlProps) {
  const rules = readLanguageRules(value);
  const ruleOf = (language: string) => rules[language] ?? DEFAULT_LANGUAGE_RULE;
  const lacksCountries = (language: string) => usesCountry(ruleOf(language).by) && !ruleOf(language).countries.length;

  function change(language: string, by: By, countries = ruleOf(language).countries) {
    onChange(JSON.stringify({ ...rules, [language]: usesCountry(by) ? { by, countries } : { by } }));
  }
  function choose(language: string, by: By) {
    const { countries } = ruleOf(language);
    // The country most of its speakers are in is a start: France for French, Brazil for Portuguese (Brazil).
    const likely = new Intl.Locale(language).maximize().region;
    change(language, by, countries.length || !likely ? countries : [likely]);
  }
  /** Countries that an earlier language with the same rule already takes. */
  function takenBefore(index: number): string[] {
    const { by, countries } = ruleOf(languages[index]);
    if (by !== "country" && by !== "either") return [];
    const before = new Set(languages.slice(0, index).map(ruleOf).filter((rule) => rule.by === by).flatMap((rule) => rule.countries));
    return countries.filter((code) => before.has(code));
  }

  return (
    <FormField description={field.helpText} error={languages.some(lacksCountries) ? undefined : error} label={field.label}>
      <div className="grid divide-y divide-cms-line rounded-cms border border-cms-line">
        {languages.map((language, index) => {
          const { by, countries } = ruleOf(language);
          const taken = takenBefore(index);
          return (
            <div className="grid gap-3 p-3" key={language}>
              <FormField className="mb-0" description={RULES[by].who(inEnglish.of(language) ?? language)} descriptionBelow label={languageLabel(language)}>
                <Select onValueChange={(next) => choose(language, next as By)} options={options} value={by} />
              </FormField>
              {usesCountry(by) ? (
                <FormField
                  className="mb-0"
                  description={taken.length ? `A language above already takes ${taken.map(countryName).join(", ")}.` : undefined}
                  descriptionBelow
                  error={lacksCountries(language) ? "Choose at least one country." : undefined}
                  label="Countries"
                >
                  <MultiPicker noun={{ one: "country", many: "countries" }} onChange={(next) => change(language, by, next)} options={countryOptions()} value={countries} />
                </FormField>
              ) : null}
            </div>
          );
        })}
      </div>
    </FormField>
  );
}
