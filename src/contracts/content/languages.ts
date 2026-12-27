/**
 * How the website finds out that a new visitor wants one of its other
 * languages: from their browser, the country they are in, the browser with the
 * country as a fallback, both together, or never by itself.
 */
export const LANGUAGE_RULES = ["browser", "country", "either", "both", "never"] as const;

export type LanguageRule = {
  by: (typeof LANGUAGE_RULES)[number];
  /** Two-letter codes, such as FR. Empty unless the rule looks at the country. */
  countries: string[];
};

/** A language without a rule of its own follows the browser. */
export const DEFAULT_LANGUAGE_RULE: LanguageRule = { by: "browser", countries: [] };

export function usesCountry(by: LanguageRule["by"]): boolean {
  return by === "country" || by === "either" || by === "both";
}

/** Reads the stored rules by language. A rule that can't be read is left out, so its language follows the browser. */
export function readLanguageRules(raw: unknown): Record<string, LanguageRule> {
  if (typeof raw !== "string" || !raw.startsWith("{")) return {};
  let stored: Record<string, Partial<LanguageRule> | null>;
  try {
    stored = JSON.parse(raw);
  } catch {
    return {};
  }
  return Object.fromEntries(Object.entries(stored).flatMap(([language, rule]) => {
    const by = LANGUAGE_RULES.find((name) => name === rule?.by);
    if (!by) return [];
    const listed: unknown[] = usesCountry(by) && Array.isArray(rule?.countries) ? rule.countries : [];
    const countries = listed.filter((code): code is string => typeof code === "string" && /^[A-Z]{2}$/.test(code));
    return usesCountry(by) && !countries.length ? [] : [[language, { by, countries }]];
  }));
}
