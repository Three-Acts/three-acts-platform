/**
 * The languages Source offers, each with its name in itself and in English. The
 * list is ours because browsers disagree: Chrome doesn't know isiXhosa or isiZulu,
 * and no browser or server knows all of South Africa's official languages.
 */
export const LANGUAGES: Readonly<Record<string, readonly [own: string, english: string]>> = {
  af: ["Afrikaans", "Afrikaans"], am: ["አማርኛ", "Amharic"], ar: ["العربية", "Arabic"], az: ["Azərbaycan", "Azerbaijani"],
  bg: ["Български", "Bulgarian"], bn: ["বাংলা", "Bangla"], bs: ["Bosanski", "Bosnian"], ca: ["Català", "Catalan"], cs: ["Čeština", "Czech"],
  cy: ["Cymraeg", "Welsh"], da: ["Dansk", "Danish"], de: ["Deutsch", "German"], el: ["Ελληνικά", "Greek"], en: ["English", "English"],
  es: ["Español", "Spanish"], et: ["Eesti", "Estonian"], eu: ["Euskara", "Basque"], fa: ["فارسی", "Persian"], fi: ["Suomi", "Finnish"],
  fil: ["Filipino", "Filipino"], fr: ["Français", "French"], ga: ["Gaeilge", "Irish"], gl: ["Galego", "Galician"], gu: ["ગુજરાતી", "Gujarati"],
  ha: ["Hausa", "Hausa"], he: ["עברית", "Hebrew"], hi: ["हिन्दी", "Hindi"], hr: ["Hrvatski", "Croatian"], hu: ["Magyar", "Hungarian"],
  hy: ["Հայերեն", "Armenian"], id: ["Indonesia", "Indonesian"], ig: ["Igbo", "Igbo"], is: ["Íslenska", "Icelandic"], it: ["Italiano", "Italian"],
  ja: ["日本語", "Japanese"], ka: ["ქართული", "Georgian"], kk: ["Қазақ тілі", "Kazakh"], km: ["ខ្មែរ", "Khmer"], kn: ["ಕನ್ನಡ", "Kannada"],
  ko: ["한국어", "Korean"], lo: ["ລາວ", "Lao"], lt: ["Lietuvių", "Lithuanian"], lv: ["Latviešu", "Latvian"], mk: ["Македонски", "Macedonian"],
  ml: ["മലയാളം", "Malayalam"], mn: ["Монгол", "Mongolian"], mr: ["मराठी", "Marathi"], ms: ["Melayu", "Malay"], mt: ["Malti", "Maltese"],
  my: ["မြန်မာ", "Burmese"], nb: ["Norsk bokmål", "Norwegian Bokmål"], ne: ["नेपाली", "Nepali"], nl: ["Nederlands", "Dutch"],
  nr: ["isiNdebele", "South Ndebele"], nso: ["Sepedi", "Northern Sotho"], pa: ["ਪੰਜਾਬੀ", "Punjabi"], pl: ["Polski", "Polish"],
  pt: ["Português", "Portuguese"], ro: ["Română", "Romanian"], ru: ["Русский", "Russian"], si: ["සිංහල", "Sinhala"], sk: ["Slovenčina", "Slovak"],
  sl: ["Slovenščina", "Slovenian"], so: ["Soomaali", "Somali"], sq: ["Shqip", "Albanian"], sr: ["Српски", "Serbian"], ss: ["siSwati", "Swati"],
  st: ["Sesotho", "Southern Sotho"], sv: ["Svenska", "Swedish"], sw: ["Kiswahili", "Swahili"], ta: ["தமிழ்", "Tamil"], te: ["తెలుగు", "Telugu"],
  th: ["ไทย", "Thai"], tn: ["Setswana", "Tswana"], tr: ["Türkçe", "Turkish"], ts: ["Xitsonga", "Tsonga"], uk: ["Українська", "Ukrainian"],
  ur: ["اردو", "Urdu"], uz: ["O‘zbek", "Uzbek"], ve: ["Tshivenḓa", "Venda"], vi: ["Tiếng Việt", "Vietnamese"], xh: ["isiXhosa", "Xhosa"],
  yo: ["Èdè Yorùbá", "Yoruba"], "zh-Hans": ["中文（简体）", "Chinese (Simplified)"], "zh-Hant": ["中文（繁體）", "Chinese (Traditional)"],
  zu: ["isiZulu", "Zulu"]
};

/** Every other language Node.js can write dates and prices in. A website can have these too, but Source doesn't offer them. */
const MORE = new Set((
  "agq ak ars as asa ast ba bas be bem bez bgc bho blo bm bo br brx bua ccp ce ceb cgg chr ckb csw cv dav dje doi dsb dua dyo dz ebu ee eo ewo "
  + "ff fo fur fy gaa gd gsw guz gv haw hsb ia ie ii jgo jmc jv kab kam kde kea kgp khq ki kkj kl kln kok ks ksb ksf ksh ku kw kxv ky lb lg lij "
  + "lmo ln lrc lu luo luy mai mas mer mfe mg mgh mi mni mua mzn naq nd nds nmg nn nnh no nqo nus nyn oc om or os pcm pms prg ps qu raj rm rn rof "
  + "rw rwk sa sah saq sat sbp sc scn sd se seh ses sg shi shn smn sn su syr szl teo tg ti tk to tok tt twq tyv tzm ug vai vec vmw vun wae wo xnr "
  + "xog yav yi yrl yue zgh zh"
).split(" "));

/** A complete language tag in its standard spelling, also from the older one with underscores: `en_ZA` is `en-ZA`. It says nothing about who knows the language. */
export function languageTag(input?: string): string | undefined {
  if (!input?.trim()) return undefined;
  try {
    return Intl.getCanonicalLocales(input.trim().replaceAll("_", "-"))[0];
  } catch {
    return undefined;
  }
}

/**
 * The tag of a language that a website can have, in any region. It goes by the
 * lists above, never by the browser or server it runs on, so both agree.
 */
export function displayLocale(input?: string): string | undefined {
  const tag = languageTag(input);
  if (!tag) return undefined;
  const { language } = new Intl.Locale(tag);
  return Object.hasOwn(LANGUAGES, language) || MORE.has(language) ? tag : undefined;
}

/**
 * How the website finds out that a new visitor wants one of its other
 * languages: from their browser, the country they are in, the browser with the
 * country as a fallback, both together, or never by itself.
 */
export const LANGUAGE_RULES = ["browser", "country", "either", "both", "never"] as const;

export type LanguageRule = {
  by: (typeof LANGUAGE_RULES)[number];
  /** Two-letter codes, such as FR. Only for a rule that looks at the country: without any, it matches nobody there. */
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
    return [[language, { by, countries: listed.filter((code): code is string => typeof code === "string" && /^[A-Z]{2}$/.test(code)) }]];
  }));
}
