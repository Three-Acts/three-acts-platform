import { createContext, type ReactNode } from "react";

/**
 * What a screen shows at the end of one field's label row, such as the language
 * its value comes from. Any `FormField` inside takes it, whichever control it is.
 */
export const FieldAside = createContext<ReactNode>(null);
