import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist", "dist-electron", "node_modules", "coverage", "outputs"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["website/public/**/*.js"],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: [
      "src/**/*.{ts,tsx}",
      "electron/**/*.ts",
      "*.ts",
      "scripts/**/*.mjs",
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
);
