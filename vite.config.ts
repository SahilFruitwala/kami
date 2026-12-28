import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import { clerkJSScriptUrl, clerkUIScriptUrl } from "@clerk/shared/loadClerkJsScript";
import { RUN_MAX_MS } from "./src/lib/narration-engine.ts";

const QUIET_BUILD_WARNINGS = new Set([
  "EVAL",
  "CIRCULAR_DEPENDENCY",
  "THIS_IS_UNDEFINED",
  "EMPTY_BUNDLE",
  "MODULE_LEVEL_DIRECTIVE",
]);

/** Where the browser will load Clerk from, so pages can ask for it before their own code has run. */
function clerkScripts(): string[] {
  const publishableKey = process.env.VITE_CLERK_PUBLISHABLE_KEY;
  const custom = ["JS_URL", "UI_URL", "JS_VERSION", "UI_VERSION", "PROXY_URL", "DOMAIN"];
  if (!publishableKey || process.env.VITE_AUTH_ENABLED === "false") return [];
  // Set up in some other way: leave it to Clerk to work out.
  if (custom.some((name) => process.env[`VITE_CLERK_${name}`] || process.env[`CLERK_${name}`])) {
    return [];
  }
  try {
    return [clerkJSScriptUrl({ publishableKey }), clerkUIScriptUrl({ publishableKey })];
  } catch {
    return [];
  }
}

export default defineConfig(({ command, isPreview }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  define: { __CLERK_SCRIPTS__: JSON.stringify(clerkScripts()) },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: "vercel",
            // Reading text in images: Tesseract loads its worker, engine and
            // language data by path, so ship those packages whole.
            traceDeps: ["tesseract.js*", "tesseract.js-core*", "@tesseract.js-data/eng*"],
            // Narration runs continue after the response (waitUntil).
            vercel: {
              functionRules: { "/api/narrations/**": { maxDuration: RUN_MAX_MS / 1000 } },
            },
            // Replaces Nitro's own filter, so keep its codes and add
            // MODULE_LEVEL_DIRECTIVE: libraries mark modules "use client",
            // which means nothing in the server bundle.
            rolldownConfig: {
              onwarn(warning, warn) {
                if (!QUIET_BUILD_WARNINGS.has(warning.code ?? "")) warn(warning);
              },
            },
          }),
        ]
      : []),
    viteReact(),
  ],
}));
