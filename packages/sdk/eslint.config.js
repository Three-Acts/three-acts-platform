import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // The SDK runs in browsers and on servers.
  { languageOptions: { ecmaVersion: 2022, globals: { ...globals.browser, ...globals.node } } }
);
