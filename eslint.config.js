import js from "@eslint/js";
import tseslint from "typescript-eslint";

// The globals each runtime gives (named here rather than through another dependency).
const browser = Object.fromEntries(
  ["window", "document", "navigator", "location", "localStorage", "fetch", "Response", "Request", "URL", "URLSearchParams",
    "AbortController", "TextDecoder", "atob", "btoa", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "console"].map((g) => [g, "readonly"]),
);
const serviceWorker = { ...browser, self: "readonly", caches: "readonly", clients: "readonly" };
const node = Object.fromEntries(["process", "Buffer", "console", "URL"].map((g) => [g, "readonly"]));

export default tseslint.config(
  { ignores: ["node_modules/", "dist/", "coverage/", "reports/", "plugins/", ".claude-plugin/", "devkit/", "bus/", "vendor/", "web/ui/", "web/vendor/", "data/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["web/**/*.js"], languageOptions: { globals: browser } },
  { files: ["web/sw.js"], languageOptions: { globals: serviceWorker } },
  { files: ["web/heic-worker.js"], languageOptions: { globals: { self: "readonly" } } },
  { files: ["tools/**/*.mjs", "*.config.*"], languageOptions: { globals: node } },
);
