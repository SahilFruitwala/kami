#!/usr/bin/env node
/**
 * Render every page once at build time and have the CDN serve the result.
 *
 * No page is rendered for a particular user (app routes are client-only, and
 * the landing page is the same for everyone), so a page view never needs the
 * server function: no cold start before the first byte. Runs after
 * `vite build`, on Vercel's Build Output (`.vercel/output`), and adds a route
 * per page with a CSP naming the hash of each inline script it contains.
 * Anything not listed in `PAGES` is still rendered by the function.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { staticContentSecurityPolicy } from "../src/lib/csp.ts";
import { isMainModule, projectRoot } from "./with-app-env.mjs";

const OUT_DIR = "_pages";

/**
 * `file` → the path to render and, for a route with a parameter, the paths it
 * serves. A page rendered for another parameter is safe: the router sees that
 * the match differs and loads the real one in the browser.
 */
export const PAGES = {
  index: { path: "/" },
  privacy: { path: "/privacy" },
  support: { path: "/support" },
  app: { path: "/app" },
  library: { path: "/library" },
  read: { path: "/read" },
  vault: { path: "/vault" },
  settings: { path: "/settings" },
  share: { path: "/share" },
  capture: { path: "/capture" },
  login: { path: "/login", src: "^/login(?:/.*)?$" },
  "sign-up": { path: "/sign-up", src: "^/sign-up(?:/.*)?$" },
  collections: { path: "/collections" },
  collection: { path: "/collections/_", src: "^/collections/[^/]+/?$" },
  compass: { path: "/compass" },
  "compass-year": { path: "/compass/year" },
  "compass-goal": { path: "/compass/goal/_", src: "^/compass/goal/[^/]+/?$" },
  "compass-quarter": { path: "/compass/q/_", src: "^/compass/q/[^/]+/?$" },
  // Redirects in the browser.
  shelves: { path: "/shelves" },
  "shelf-join": { path: "/shelves/join" },
  "shelf-item": {
    path: "/shelves/books/_",
    src: "^/shelves/(?:movies|series|books|places|restaurants)/[^/]+/?$",
  },
  movies: { path: "/shelves/movies" },
  series: { path: "/shelves/series" },
  books: { path: "/shelves/books" },
  wishlist: { path: "/shelves/wishlist" },
  places: { path: "/shelves/places" },
  restaurants: { path: "/shelves/restaurants" },
};

/** Pages that never sign anyone in (`PUBLIC_PATHS` in src/lib/auth/load-provider.ts). */
const PUBLIC_PAGES = new Set(["/", "/privacy", "/support"]);

const srcOf = ({ path, src }) => src ?? (path === "/" ? "^/$" : `^${path}/?$`);

/**
 * `sha256-…` of every inline script in `html`, as CSP wants them: over the text
 * the browser's parser ends up with, which turns NUL (the router's match ids
 * have some) into U+FFFD and every line ending into `\n`.
 */
export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\ssrc\s*=/i.test(attrs) || !body) continue;
    const parsed = body.replaceAll("\0", "\uFFFD").replace(/\r\n?/g, "\n");
    hashes.add(`sha256-${createHash("sha256").update(parsed).digest("base64")}`);
  }
  return [...hashes];
}

/** Routes for the rendered pages, ahead of everything Nitro wrote. */
export function pageRoutes(pages) {
  return [
    // Only by the page's own path, which is where its policy is attached.
    { src: `^/${OUT_DIR}(?:/.*)?$`, status: 404 },
    ...pages.map(({ file, src, html }) => ({
      src,
      dest: `/${OUT_DIR}/${file}.html`,
      headers: {
        "cache-control": "public, max-age=0, must-revalidate",
        "content-security-policy": staticContentSecurityPolicy(inlineScriptHashes(html)),
      },
    })),
  ];
}

/**
 * `<link rel=modulepreload>` for the sign-in chunk and what it imports. The
 * entry script loads it lazily, which would cost an extra round trip.
 */
export function withAuthPreloads(html, assets) {
  const entry = [...assets.keys()].find((name) => /^provider-[\w-]+\.js$/.test(name));
  if (!entry) return html;
  const files = new Set([entry]);
  for (const file of files) {
    for (const [, dep] of (assets.get(file) ?? "").matchAll(
      /(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g,
    )) {
      files.add(dep);
    }
  }
  const links = [...files]
    .filter((file) => !html.includes(`/assets/${file}`))
    .map((file) => `<link rel="modulepreload" href="/assets/${file}"/>`)
    .join("");
  return html.replace("</head>", `${links}</head>`);
}

async function main() {
  const output = join(projectRoot(), ".vercel/output");
  // Read when the server's modules load, so set before importing them.
  process.env.KAMI_PRERENDER = "1";
  // No page touches the database, but the API routes in the same bundle insist on a URL.
  process.env.DATABASE_URL ||= "postgresql://prerender@127.0.0.1:1/none";
  const server = await import(
    pathToFileURL(join(output, "functions/__server.func/index.mjs")).href
  );

  const assetDir = join(output, "static/assets");
  const assets = new Map(
    readdirSync(assetDir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => [name, readFileSync(join(assetDir, name), "utf8")]),
  );

  const pages = [];
  for (const [file, page] of Object.entries(PAGES)) {
    const response = await server.default.fetch(
      new Request(`https://kami.invalid${page.path}`, { headers: { accept: "text/html" } }),
      { waitUntil() {} },
    );
    let html = await response.text();
    if (response.status !== 200 || !html.includes("</html>")) {
      throw new Error(`${page.path} rendered as ${response.status}`);
    }
    if (!PUBLIC_PAGES.has(page.path)) html = withAuthPreloads(html, assets);
    pages.push({ file, src: srcOf(page), html });
  }

  mkdirSync(join(output, "static", OUT_DIR), { recursive: true });
  for (const { file, html } of pages) {
    writeFileSync(join(output, "static", OUT_DIR, `${file}.html`), html);
  }
  const configPath = join(output, "config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  config.routes = [...pageRoutes(pages), ...config.routes];
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  console.log(`[prerender] ${pages.length} pages`);
}

if (isMainModule(import.meta.url)) {
  main().then(
    // The server bundle keeps timers alive.
    () => process.exit(0),
    (err) => {
      console.error("[prerender]", err);
      process.exit(1);
    },
  );
}
