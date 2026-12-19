import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
    {ignores: ["dist", "build-test", "build-web", "release-builds", "node_modules"]},
    {
        files: ["src/**/*.ts", "test/**/*.ts"],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        rules: {
            "max-len": ["error", {code: 120, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreUrls: true}],
            "quotes": ["error", "double", {avoidEscape: true, allowTemplateLiterals: true}],
            "semi": "error",
            "no-bitwise": "error",
            // The code base is CommonJS and uses import x = require()
            "@typescript-eslint/no-require-imports": "off",
            "@typescript-eslint/no-explicit-any": "off",
            // Existing code, worth cleaning up but not worth failing on
            "@typescript-eslint/no-unused-vars": ["warn", {args: "none", caughtErrors: "none"}],
            "no-useless-assignment": "warn",
            "no-useless-catch": "warn",
        },
    },
    {
        // The web page and its tests
        files: ["web/**/*.js", "scripts/**/*.mjs", "test/**/*.mjs", "test/**/*.cjs"],
        extends: [js.configs.recommended],
        languageOptions: {
            globals: Object.fromEntries([
                // browser
                "window", "document", "location", "localStorage", "sessionStorage", "confirm", "Blob", "TextEncoder",
                "TextDecoder", "atob", "btoa", "AbortSignal",
                // both
                "URL", "URLSearchParams", "fetch", "Response", "console", "setTimeout", "clearTimeout", "globalThis",
                // node
                "process", "Buffer", "require", "__dirname",
                // mocha
                "describe", "it", "before", "after", "beforeEach", "afterEach",
            ].map((name) => [name, "readonly"])),
        },
        rules: {
            "max-len": ["error", {code: 140, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreUrls: true}],
            "semi": "error",
            "no-unused-vars": ["error", {args: "none", caughtErrors: "none"}],
        },
    },
    {
        files: ["test/**/*.ts"],
        // chai assertions such as expect(x).to.be.true are expressions
        rules: {"@typescript-eslint/no-unused-expressions": "off"},
    },
);
