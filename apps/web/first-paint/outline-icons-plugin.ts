import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { isAppPage } from "./app-page.ts";

const PLACE = "<!-- loading outline icons -->";
const DRAWINGS = path.join(import.meta.dirname, "../src/loading-outline/outline-icons.txt");

/**
 * Embed the control SVGs in a template so the outline script can copy them before the app loads.
 * The template itself stays hidden.
 */
export function withOutlineIcons(html: string): string {
  if (html.split(PLACE).length !== 2) throw new Error(`index.html needs "${PLACE}" once.`);
  const drawings = readFileSync(DRAWINGS, "utf8").replaceAll("\n", "");
  // A function, so a "$" in the drawings stays as it is.
  return html.replace(PLACE, () => `<template id="loading-outline-icons">${drawings}</template>`);
}

export function outlineIconsPlugin(): Plugin {
  return {
    name: "nido-outline-icons",
    transformIndexHtml: (html, { filename }) =>
      isAppPage(filename) ? withOutlineIcons(html) : undefined,
  };
}
