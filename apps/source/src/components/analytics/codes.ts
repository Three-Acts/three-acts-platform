import { LANGUAGES } from "@three-acts/sdk/content";

/** The provider names countries and languages in English. These find the two-letter code each name stands for. */
const LETTERS = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
const plain = (name: string) => name.normalize("NFKD").replace(/\p{M}|[’'.]/gu, "").replace(/ and /g, " & ").toLowerCase();

function codesOf(type: "region" | "language"): Map<string, string> {
  const codes = new Map<string, string>();
  // The browser's own names come after these, for the languages it knows.
  if (type === "language") for (const [tag, [, name]] of Object.entries(LANGUAGES)) if (tag.length === 2) codes.set(plain(name), tag.toUpperCase());
  for (const style of ["long", "short"] as const) {
    const names = new Intl.DisplayNames("en", { type, style, fallback: "none" });
    for (const code of LETTERS.flatMap((first) => LETTERS.map((second) => first + second))) {
      const tag = type === "language" ? code.toLowerCase() : `und-${code}`;
      // Codes that were replaced, such as DD for Germany, still have the name of the one in use.
      if (Intl.getCanonicalLocales(tag)[0] !== tag) continue;
      const name = names.of(type === "language" ? tag : code);
      if (name) codes.set(plain(name), code);
    }
  }
  return codes;
}

let countries: Map<string, string> | undefined;
let languages: Map<string, string> | undefined;
export const countryCode = (name: string) => (countries ??= codesOf("region")).get(plain(name));
export const languageCode = (name: string) => (languages ??= codesOf("language")).get(plain(name));
