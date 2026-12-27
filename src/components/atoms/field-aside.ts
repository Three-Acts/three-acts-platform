import { createContext, useContext, type ReactNode } from "react";

/**
 * What a screen shows at the end of one field's label row, such as the language
 * its value comes from. Any `FormField` inside takes it, whichever control it is.
 */
export const FieldAside = createContext<ReactNode>(null);

/** The language the words in a field are in, for spelling checks and screen readers. Nothing outside a site, where it's the app's own. */
export const TextLanguage = createContext<string | undefined>(undefined);

/** Each text runs the way it's written, so Arabic starts at the right even in an English app. */
export const useTextLanguage = () => ({ dir: "auto", lang: useContext(TextLanguage) }) as const;
