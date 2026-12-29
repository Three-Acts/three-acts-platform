/** What someone chose to see, kept in this browser. */
export function readChoice<T extends object>(key: string): Partial<T> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" ? value as Partial<T> : {};
  } catch {
    return {};
  }
}

export function keepChoice(key: string, value: object) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
}
