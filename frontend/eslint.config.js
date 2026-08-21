import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      // eslint-plugin-react-hooks@7's "recommended"/"recommended-latest" configs bundle
      // React Compiler diagnostics (purity, globals, immutability, ...) that assume code
      // written for the compiler. This project doesn't use it, and those rules flag
      // pre-existing patterns (e.g. Toast.tsx's module-level ref, CartDrawer's
      // Date.now() in render) that belong to other tasks' file ownership. Keep just the
      // two rules that check actual hook-usage correctness.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    files: ["*.config.{js,ts}"],
    languageOptions: {
      globals: globals.node,
    },
  },
);
