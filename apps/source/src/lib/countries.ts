// Areas, groups of countries and test codes that the browser also has a name for. No visitor's country is one of these.
const NOT_COUNTRIES = new Set(["AC", "CP", "CQ", "DG", "EA", "EU", "EZ", "IC", "QO", "TA", "UN", "XA", "XB", "ZZ"]);

const names = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
export const countryName = (code: string) => names.of(code) ?? code;

let known: { value: string; label: string }[] | undefined;

/** Every country by name. The browser has the names but no list of them, so this asks for each possible code. */
export function countryOptions() {
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  known ??= letters.flatMap((first) => letters.map((second) => first + second))
    // An old or alternative code, such as UK, leads to its current one.
    .filter((code) => !NOT_COUNTRIES.has(code) && names.of(code) && new Intl.Locale(`und-${code}`).region === code)
    .map((code) => ({ value: code, label: countryName(code) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return known;
}
