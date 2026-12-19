import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
    {ignores: ["dist", "build-test", "release-builds", "node_modules"]},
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
        files: ["test/**/*.ts"],
        // chai assertions such as expect(x).to.be.true are expressions
        rules: {"@typescript-eslint/no-unused-expressions": "off"},
    },
);
