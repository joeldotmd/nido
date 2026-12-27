import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRegisteredNests, requireHomePath } from "@nido/core";
import { addressKind, compactId, nestSegment, titleSlug } from "@nido/core/addresses";
import type { ItemListing, ItemSummary, NestSummary } from "@nido/core/content-contract";
import { expect, test } from "@playwright/test";
import { fileStates } from "../support/file-states.js";
import { type NidoServers, startNido } from "../support/nido-servers.js";
import { breadcrumbItem, closeSidebarOverlay } from "../support/workspace.js";

/*
 * Reads the real Home, only when run with `bun run check:real-home`. Without a saved Home,
 * `playwright.config.ts` prints "No Nido Home found; real-Home check skipped." and stops. At
 * desktop and phone sizes it starts the API and the Web dev server over the Home, opens up to
 * `ITEMS_PER_NEST` items per Nest that already have an ID, in every mode, by their addresses, and
 * saves a screenshot of each to `output/`, which Git ignores. Before and after, it records every
 * folder's path and every file's path, size and modified time in the Home, `.nido` included, and
 * fails if anything changed apart from what `daemonWrites` allows.
 */

// Enough to see each kind of item without opening all of a large Nest.
const ITEMS_PER_NEST = 20;
const FOLDERS_PER_NEST = 200;
const OUTPUT = fileURLToPath(new URL("output", import.meta.url));

type ItemWithId = ItemSummary & { id: string };

/**
 * What the running daemon rewrites on its own, by path from the Home: temporary files, and each
 * Nest's catalog, `.nido/reconciliation/` and content audit log. Anything else that changes fails
 * the check. Its status lives in this computer's state folder, outside the Home, so a write to
 * `.nido/daemon/` is a bug.
 */
async function daemonWrites(homePath: string): Promise<(path: string) => boolean> {
  const nests = (await loadRegisteredNests(homePath)).map(({ rootPath }) =>
    relative(homePath, rootPath).split(sep).join("/"),
  );
  const files = nests.map((nest) => posix.join(nest, ".nido/audit/content/events.jsonl"));
  const folders = nests.flatMap((nest) =>
    [".nido/catalog/", ".nido/reconciliation/"].map((folder) => posix.join(nest, folder)),
  );
  return (path) =>
    path.endsWith(".tmp") ||
    files.includes(path) ||
    folders.some((folder) => path.startsWith(folder));
}

async function getJson<T>(servers: NidoServers, path: string): Promise<T> {
  const url = `${servers.webUrl}${path}`;
  const response = await fetch(url, { headers: servers.programHeaders });
  expect(response.ok, url).toBe(true);
  const body: T = await response.json();
  return body;
}

/**
 * Up to `ITEMS_PER_NEST` items that already have an ID, nearest the Nest top first. A duplicated
 * ID is left out, as opening it would give the item a new one.
 */
async function itemsWithIds(servers: NidoServers, nestId: string): Promise<ItemWithId[]> {
  const found: ItemWithId[] = [];
  const folders = ["."];
  for (let read = 0; read < FOLDERS_PER_NEST && found.length < ITEMS_PER_NEST; read++) {
    const path = folders.shift();
    if (path === undefined) break;
    const query = new URLSearchParams({ path });
    const listing = await getJson<ItemListing>(servers, `/v1/nests/${nestId}/items?${query}`);
    for (const item of listing.items) {
      if (item.canContain) folders.push(item.path);
      const { id } = item;
      if (id !== null && !item.issues.some(({ code }) => code === "duplicate-id")) {
        found.push({ ...item, id });
      }
    }
  }
  return found.slice(0, ITEMS_PER_NEST);
}

test("opens items that already have IDs in every mode, and changes nothing", async ({
  page,
}, testInfo) => {
  const homePath = await requireHomePath({ env: process.env });
  const skipped = await daemonWrites(homePath);
  const before = await fileStates(homePath, skipped);
  // The servers get their own config folder, pointed at the same Home, so nothing touches yours.
  const configDir = await mkdtemp(join(tmpdir(), "nido-real-home-"));
  let servers: NidoServers | undefined;
  let opened = 0;
  try {
    servers = await startNido(homePath, configDir);
    const { webUrl } = servers;
    await servers.signIn(page.context());
    const { nests } = await getJson<{ nests: NestSummary[] }>(servers, "/v1/nests");
    for (const nest of nests.filter(({ status }) => status === "ok")) {
      const segment = nestSegment(nest.displayName, nest.id);
      for (const item of await itemsWithIds(servers, nest.id)) {
        // Never the path form, which gives an item an ID.
        const titleId = `${titleSlug(item.name)}-${compactId(item.id)}`;
        for (const mode of item.modes) {
          await page.goto(
            `${webUrl}/n/${segment}/${addressKind(item.kind)}/${titleId}?mode=${mode}`,
          );
          await closeSidebarOverlay(page);
          // A Page has no title above it, so its breadcrumb's name says it opened.
          const heading = page.getByRole("heading", { level: 1 });
          await expect(breadcrumbItem(page).or(heading).first()).toBeAttached();
          await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
          await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
          await expect(heading.filter({ hasText: /^Not found$/ })).toHaveCount(0);
          await page.screenshot({
            path: join(OUTPUT, testInfo.project.name, segment, `${titleId}-${mode}.png`),
          });
          opened++;
        }
      }
    }
  } finally {
    try {
      await servers?.stop();
    } finally {
      await rm(configDir, { recursive: true, force: true });
      // Also when a view failed or the servers didn't start, so a failed run still says whether
      // the Home changed. A soft check keeps that first failure as the test's error.
      expect.soft(await fileStates(homePath, skipped), "files in the Home").toEqual(before);
    }
  }
  // A Home with nothing to open proves nothing.
  expect(opened, "modes opened").toBeGreaterThan(0);
});
