import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";
import type { Plugin } from "vite";

function getAbsolutePath(value: string) {
  return dirname(fileURLToPath(import.meta.resolve(`${value}/package.json`)));
}

function storyImporterDiagnostics(): Plugin {
  return {
    name: "nido-storybook-importer-diagnostics",
    enforce: "post",
    transform(code, id) {
      if (!id.includes("storybook-stories.js")) return null;

      const original = "return await importers[path]();";
      if (!code.includes(original)) return null;

      return code.replace(
        original,
        [
          "const importer = importers[path];",
          "if (!importer) {",
          "  throw new Error(`Missing Storybook importer for ${JSON.stringify(path)}. Available import paths: ${JSON.stringify(Object.keys(importers))}`);",
          "}",
          "return await importer();",
        ].join("\n"),
      );
    },
  };
}

const config: StorybookConfig = {
  // The Web app's stories, and those of the packages its screens come from.
  stories: ["../src", "../../../packages/ui/src", "../../../packages/chats/src"].map(
    (directory) => ({ directory, files: "**/*.stories.@(js|jsx|mjs|ts|tsx)" }),
  ),
  addons: [
    getAbsolutePath("@storybook/addon-vitest"),
    getAbsolutePath("@storybook/addon-a11y"),
    getAbsolutePath("@storybook/addon-docs"),
  ],
  framework: getAbsolutePath("@storybook/react-vite"),
  // No usage data goes to Storybook's servers.
  core: { disableTelemetry: true },
  // `bun run shots` builds React's development bundle, where Storybook draws a story inside `act`,
  // so play starts once the story is on screen. The production bundle can start play too early.
  features: { developmentModeForBuild: process.env.NIDO_STORYBOOK_SHOTS === "1" },
  // Serves `mockServiceWorker.js`, the worker that answers stories with the demo answers.
  staticDirs: ["../public"],
  async viteFinal(viteConfig) {
    // Dedupe React so workspace hooks and the preview renderer use the same runtime after Vite
    // reoptimizes dependencies.
    viteConfig.resolve ??= {};
    viteConfig.resolve.dedupe = [
      ...new Set([...(viteConfig.resolve.dedupe ?? []), "react", "react-dom"]),
    ];
    viteConfig.optimizeDeps ??= {};
    viteConfig.optimizeDeps.include = [
      ...new Set([
        ...(viteConfig.optimizeDeps.include ?? []),
        "react",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ]),
    ];
    viteConfig.plugins ??= [];
    viteConfig.plugins.push(storyImporterDiagnostics());
    return viteConfig;
  },
};

export default config;
