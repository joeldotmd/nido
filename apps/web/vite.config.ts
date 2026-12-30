/// <reference types="vitest/config" />
import { defineConfig, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import modernFileIconsManifest from "modern-file-icons/manifest.json";
import path from "node:path";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { configDefaults, type TestProjectInlineConfiguration } from "vitest/config";
import {
  getModernFileIconsPublicDirectory,
  getModernFileIconsRendering,
  MODERN_FILE_ICONS_ICON_DIRECTORY,
} from "./src/lib/modern-file-icons-manifest.ts";
import { collectIconThemeAssetPaths } from "./src/lib/vscode-icon-theme-manifest.ts";
import { nidoIconData } from "./icon-data/icon-data-plugin.ts";
import { outlineIconsPlugin } from "./first-paint/outline-icons-plugin.ts";
import { stylesAfterOutlinePlugin } from "./first-paint/styles-after-outline-plugin.ts";
import { compressedCopiesPlugin } from "./compressed-copies/compressed-copies-plugin.ts";
import { StoryEvents, storyStarted } from "./.storybook/story-events.ts";
import { storyTimeout } from "./.storybook/story-limits.ts";
import { testWorkers } from "./src/test/test-workers.ts";

// Bundle the pinned Modern File Icons release with its notices so artwork loads offline from
// Nido's own origin. Collecting the reachable assets fails the build on a missing or unsafe
// manifest definition.
const modernFileIconsPackage = path.resolve(import.meta.dirname, "node_modules/modern-file-icons");
const modernFileIconsPublicDirectory = getModernFileIconsPublicDirectory(
  getModernFileIconsRendering(modernFileIconsManifest).version,
);
const modernFileIconsFile = (relativePath: string) =>
  normalizePath(path.resolve(modernFileIconsPackage, relativePath));
const modernFileIconsAssets = collectIconThemeAssetPaths(
  modernFileIconsManifest,
  MODERN_FILE_ICONS_ICON_DIRECTORY,
).map((assetPath) => modernFileIconsFile(MODERN_FILE_ICONS_ICON_DIRECTORY + assetPath));

// UI icon artwork (Solar, Lucide, Hugeicons) is compiled into the bundle, so ship each library's
// license with the build: Solar's MIT code license and the CC BY 4.0 notice crediting 480 Design,
// Lucide's ISC license (with the MIT notice for its Feather-derived icons), and Hugeicons' MIT
// license for the free icon set and its React renderer.
const packageFile = (packageName: string, relativePath: string) =>
  normalizePath(path.resolve(import.meta.dirname, "node_modules", packageName, relativePath));
// The icon libraries belong to `@nido/ui`, so their licenses come from its `node_modules`.
const uiPackageFile = (packageName: string, relativePath: string) =>
  normalizePath(
    path.resolve(import.meta.dirname, "../../packages/ui/node_modules", packageName, relativePath),
  );

// The PDF reader's files that pdf.js fetches as a PDF needs them, served from Nido's own origin:
// CMaps for Chinese, Japanese and Korean text, the standard fonts for PDFs that don't embed theirs,
// the image decoders and the color profile for CMYK images. The scripting sandbox's files
// (`quickjs-eval`) are left out, since PDF scripts never run on the web. Their licenses ship with
// them, for About → Credits; the color profile's is CC0.
const pdfjsFile = (relativePath: string) => packageFile("pdfjs-dist", relativePath);
const PDFJS_DECODERS = ["jbig2", "openjpeg"].flatMap((decoder) => [
  `${decoder}.wasm`,
  `${decoder}_nowasm_fallback.js`,
]);
/** Each folder of pdf.js's licenses, kept apart since two are named `LICENSE`. */
const PDFJS_LICENSES: Record<string, string[]> = {
  "": ["LICENSE"],
  wasm: ["JBIG2", "OPENJPEG", "QCMS", "PDFJS_JBIG2", "PDFJS_OPENJPEG", "PDFJS_QCMS"].map(
    (name) => `LICENSE_${name}`,
  ),
  cmaps: ["LICENSE"],
  standard_fonts: ["LICENSE_FOXIT", "LICENSE_LIBERATION"],
};

// Browser tests run with "reduce motion" on, so they never wait on an animation. Stories tagged
// "motion" run in a second project with animations on, to check animated closing.
// Both `checks` and `web-unit` skip these projects. The `stories` part runs them together.
// `.storybook/story-limits.ts` says how long each story gets.
const STORY_TIMEOUT = storyTimeout(process.env);
// CI leaves NIDO_TEST_WORKERS unset and limits stories to two workers to avoid timeouts.
// A manual cap applies to every project because Vitest requires matching worker counts.
const workerCap = testWorkers(process.env);
// `checks` leaves unit tests to `web-unit` and also skips stories. Vitest rejects an empty
// project list, so keep the unit project with no matching files and allow an empty run.
const skipUnitTests = process.env.NIDO_SKIP_WEB_UNIT_TESTS === "1";
const storyWorkers = workerCap ?? (process.env.CI ? 2 : undefined);
// Only the Story tests job sets NIDO_STORY_EVENTS. Keep Vitest's usual reporters
// so GitHub still shows test failures alongside the separate story log.
const storyEvents = process.env.NIDO_STORY_EVENTS;
const storyEventsSetup = storyEvents ? ["./.storybook/story-events-setup.ts"] : [];
const storyEventsCommands = storyEvents ? { storyStarted: storyStarted(storyEvents) } : undefined;
const browserTestProjects: TestProjectInlineConfiguration[] =
  process.env.NIDO_SKIP_BROWSER_TESTS === "1"
    ? []
    : [
        {
          extends: true,
          plugins: [
            storybookTest({
              configDir: path.resolve(import.meta.dirname, ".storybook"),
              tags: { exclude: ["motion"] },
            }),
          ],
          test: {
            name: "storybook",
            testTimeout: STORY_TIMEOUT,
            maxWorkers: storyWorkers,
            setupFiles: ["./.storybook/story-cleanup.ts", ...storyEventsSetup],
            browser: {
              enabled: true,
              commands: storyEventsCommands,
              headless: true,
              provider: playwright({ contextOptions: { reducedMotion: "reduce" } }),
              instances: [{ browser: "chromium" }],
            },
          },
        },
        {
          extends: true,
          plugins: [
            storybookTest({
              configDir: path.resolve(import.meta.dirname, ".storybook-motion"),
              tags: { include: ["motion"] },
            }),
          ],
          test: {
            name: "storybook-motion",
            testTimeout: STORY_TIMEOUT,
            maxWorkers: storyWorkers,
            setupFiles: ["./.storybook/story-cleanup.ts", ...storyEventsSetup],
            browser: {
              enabled: true,
              commands: storyEventsCommands,
              headless: true,
              provider: playwright({}),
              instances: [{ browser: "chromium" }],
            },
          },
        },
      ];

// The API sets the same headers when it serves the Web app itself (`apps/api/src/own-answers.ts`).
const OWN_PAGE_ONLY = {
  "x-frame-options": "SAMEORIGIN",
  "content-security-policy": "frame-ancestors 'self'",
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Every UI icon's drawing data, for chosen icons and the icon picker (icon-data/).
    nidoIconData(),
    viteStaticCopy({
      targets: [
        {
          src: modernFileIconsAssets,
          dest: modernFileIconsPublicDirectory,
          rename: { stripBase: true },
        },
        {
          src: ["LICENSE", "NOTICE.md", "THIRD-PARTY-NOTICES.md"].map(modernFileIconsFile),
          dest: modernFileIconsPublicDirectory,
          rename: { stripBase: true },
        },
        {
          src: modernFileIconsFile("licenses/*.md"),
          dest: `${modernFileIconsPublicDirectory}/licenses`,
          rename: { stripBase: true },
        },
        {
          src: ["LICENSE", "LICENSE-THIRD-PARTY"].map((file) =>
            uiPackageFile("@solar-icons/react", file),
          ),
          dest: "licenses/solar-icons",
          rename: { stripBase: true },
        },
        {
          src: uiPackageFile("lucide-react", "LICENSE"),
          dest: "licenses/lucide",
          rename: { stripBase: true },
        },
        {
          src: uiPackageFile("@hugeicons/core-free-icons", "LICENSE.md"),
          dest: "licenses/hugeicons/core-free-icons",
          rename: { stripBase: true },
        },
        {
          src: uiPackageFile("@hugeicons/react", "LICENSE.md"),
          dest: "licenses/hugeicons/react",
          rename: { stripBase: true },
        },
        {
          src: pdfjsFile("cmaps/*.bcmap"),
          dest: "pdfjs/cmaps",
          rename: { stripBase: true },
        },
        {
          src: pdfjsFile("standard_fonts/*.{pfb,ttf}"),
          dest: "pdfjs/standard_fonts",
          rename: { stripBase: true },
        },
        {
          src: [...PDFJS_DECODERS, "qcms_bg.wasm"].map((file) => pdfjsFile(`wasm/${file}`)),
          dest: "pdfjs/wasm",
          rename: { stripBase: true },
        },
        {
          src: pdfjsFile("iccs/*.icc"),
          dest: "pdfjs/iccs",
          rename: { stripBase: true },
        },
        ...Object.entries(PDFJS_LICENSES).map(([folder, files]) => ({
          src: files.map((file) => pdfjsFile(folder ? `${folder}/${file}` : file)),
          dest: folder ? `licenses/pdfjs/${folder}` : "licenses/pdfjs",
          rename: { stripBase: true } as const,
        })),
        {
          src: packageFile("@videojs/react", "LICENSE"),
          dest: "licenses/videojs",
          rename: { stripBase: true },
        },
        // The React Compiler runtime ships without a license file; its source points at the React
        // repository's MIT license, which the react package ships as is.
        {
          src: packageFile("react", "LICENSE"),
          dest: "licenses/react-compiler-runtime",
          rename: { stripBase: true },
        },
      ],
    }),
    outlineIconsPlugin(),
    // Let the browser paint the outline before the stylesheet loads.
    stylesAfterOutlinePlugin(),
    // Build smaller gzip and Brotli copies of scripts and styles for the API to serve.
    compressedCopiesPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // The journeys start one dev server per Playwright worker, all from this folder. Sharing
  // `node_modules/.vite` would let them optimize over each other's files, so each gets its own
  // folder (`e2e/support/nido-servers.ts`). Unset, Vite uses its default.
  cacheDir: process.env.NIDO_VITE_CACHE_DIR,
  // Imports Vite only finds mid-run; optimizing them then reloads the browser tests.
  optimizeDeps: {
    include: [
      "@nido/core > get-east-asian-width",
      "@nido/core > github-slugger",
      "@nido/core > mdast-util-to-markdown",
      "@nido/ui > @solar-icons/react/lib/IconBase",
      "@tanstack/react-query",
      "pdfjs-dist",
      "pdfjs-dist/web/pdf_viewer.mjs",
    ],
  },
  // The local Nido API (`bun run dev:api`). `vite preview` uses the same proxy and allowed hosts.
  server: {
    headers: OWN_PAGE_ONLY,
    proxy: {
      "/v1": {
        target: `http://127.0.0.1:${process.env.NIDO_API_PORT ?? "3001"}`,
        // When the API stops mid-response, the proxy leaves the browser's side open, so the
        // settings stream would never notice. End it too.
        configure(proxy) {
          proxy.on("proxyRes", (proxyRes, _request, response) => {
            proxyRes.on("close", () => {
              if (!proxyRes.complete) response.destroy();
            });
          });
        },
      },
    },
    // The owner's trusted hostnames, parsed the same way as Core's `parseTrustedHosts`
    // (`packages/core/src/setup/web-env.ts`), which the API's loopback guard reads them with. Start
    // the API with the same NIDO_TRUSTED_HOSTS.
    allowedHosts: (process.env.NIDO_TRUSTED_HOSTS ?? "")
      .split(",")
      .map((hostname) => hostname.trim().toLowerCase())
      .filter((hostname) => hostname !== ""),
  },
  test: {
    passWithNoTests: skipUnitTests,
    reporters: storyEvents
      ? [...configDefaults.reporters, new StoryEvents(storyEvents)]
      : configDefaults.reporters,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: skipUnitTests ? [] : configDefaults.include,
          maxWorkers: workerCap,
          globals: true,
          environment: "happy-dom",
          // The HTML preview's <iframe> would otherwise fetch a real port, past the test server.
          environmentOptions: { happyDOM: { settings: { disableIframePageLoading: true } } },
          // A test that draws the whole app took up to 14s on a busy shared machine, against
          // about 1s on an idle one, and some ran past 15s. 30s, as a story gets off CI.
          testTimeout: 30_000,
          setupFiles: ["./src/test/setup.ts"],
          // Code colors come from `@lezer/highlight`'s tags. Left to Node, a grammar loaded later
          // could get a second copy of them that `@nido/ui/syntax` doesn't match, and code would
          // stay plain. Through Vite, every grammar shares the one copy.
          server: { deps: { inline: [/[\\/]@lezer[\\/]/, /[\\/]@codemirror[\\/]/] } },
          // Monaco is about 650 files. Without this, each test file that reaches it imports them
          // one by one, which took over 60s on a busy machine. Pre-bundled, Node imports one file.
          // Vite then prints a deprecation line about `optimizeDeps.rollupOptions` once per run:
          // Vitest passes Vite's resolved options, which still carry the old name, back in.
          deps: {
            optimizer: {
              client: {
                enabled: true,
                include: [
                  "monaco-editor/editor/editor.api",
                  // Keep in step with the languages source-viewer-languages.ts registers. A language
                  // left out loads a second copy of Monaco and registers itself on that copy.
                  ...[
                    "css",
                    "html",
                    "javascript",
                    "markdown",
                    "python",
                    "shell",
                    "sql",
                    "typescript",
                  ].map((language) => `monaco-editor/languages/definitions/${language}/register`),
                ],
                // Node can't import Monaco's CSS, and happy-dom doesn't need it.
                extensions: [".css"],
                rolldownOptions: { moduleTypes: { ".css": "empty" } },
              },
            },
          },
        },
      },
      ...browserTestProjects,
    ],
  },
});
