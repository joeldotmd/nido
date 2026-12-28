import { writeFile } from "node:fs/promises";
import type { Frame, Page } from "@playwright/test";
import { expect, layout, type Nido, test } from "../support/fixtures.js";
import { openInExplorer, openSidebar, pickMode } from "../support/workspace.js";

const FILE = "sealed-check.html";
const OUTSIDE = "https://outside.example/";

// Each check writes what it found into the page, so the journey reads it from the frame.
const SEALED_CHECK = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sealed check</title>
<style>#layout { color: rgb(0, 128, 0); }</style></head>
<body>
<h1 id="layout">Layout and text</h1>
<p id="ran"></p>
<ul id="results"></ul>
<img id="outside-image" src="${OUTSIDE}image.png" alt="">
<p>
  <a id="outside-link" href="${OUTSIDE}">Outside link</a>
  <a id="nido-link" href="/">Nido link</a>
  <a id="top-link" href="${OUTSIDE}" target="_top">Top link</a>
  <a id="window-link" href="${OUTSIDE}" target="_blank">Window link</a>
  <button id="move" type="button" onclick="location.href = '${OUTSIDE}'">Move</button>
</p>
<form method="post" action="${OUTSIDE}post"><button id="post">Post</button></form>
<script>
  const note = (key, value) => {
    const item = document.createElement("li");
    item.dataset.check = key;
    item.textContent = value;
    document.getElementById("results").append(item);
  };
  const tryRead = (key, read) => {
    try { note(key, String(read())); } catch { note(key, "blocked"); }
  };
  document.getElementById("ran").textContent = "Script ran";
  note("origin", self.origin);
  tryRead("storage", () => localStorage.length);
  tryRead("cookie", () => document.cookie);
  tryRead("parent", () => parent.document.title);
  tryRead("top", () => top.location.href);
  fetch("/v1/settings").then(() => note("fetch-nido", "reached"), () => note("fetch-nido", "blocked"));
  fetch("${OUTSIDE}").then(() => note("fetch-outside", "reached"), () => note("fetch-outside", "blocked"));
  const image = document.getElementById("outside-image");
  image.onerror = () => note("image", "blocked");
  image.onload = () => note("image", "loaded");
  alert("An alert");
  note("alert", "done");
</script>
</body></html>
`;

/** The sealed route for the check file, as the Web app's frame loads it. */
const sealedUrl = (nido: Nido) =>
  `${nido.webUrl}/v1/nests/${nido.personal.id}/html-preview?path=${encodeURIComponent(`inbox/${FILE}`)}`;

/** Opens the check file, in Preview by default, and returns its sealed frame once its script ran. */
async function openSealedCheck(page: Page, nido: Nido): Promise<Frame> {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", FILE);
  // An HTML file opens in Preview, its default mode, so the address names no mode.
  await expect(page.getByRole("combobox", { name: "Mode" })).toContainText("Preview");
  await expect(page).not.toHaveURL(/[?&]mode=/);
  const holder = page.locator(`iframe[title="${FILE}"]`);
  await expect(holder).toBeVisible();
  const sealed = holder.contentFrame().locator("iframe").contentFrame();
  await expect(sealed.locator("#layout")).toHaveText("Layout and text");
  // Match through `&seen=` because the file’s reading varies between API runs.
  const frame = page
    .frames()
    .find((candidate) => candidate.url().startsWith(`${sealedUrl(nido)}&seen=`));
  if (!frame) throw new Error("The sealed frame isn't loaded.");
  return frame;
}

test.beforeAll(async ({ nido }) => {
  await writeFile(nido.at("inbox", FILE), SEALED_CHECK);
});

test("runs an HTML file's script sealed off from Nido and the internet", async ({ page, nido }) => {
  const outsideRequests: string[] = [];
  const dialogs: string[] = [];
  // Nothing should reach outside.example; if anything tries, it's recorded and never sent.
  await page.context().route(`${OUTSIDE}**`, async (route) => {
    outsideRequests.push(route.request().url());
    await route.abort();
  });
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });

  const frame = await openSealedCheck(page, nido);
  await expect(frame.locator("#ran")).toHaveText("Script ran");
  const check = (key: string) => frame.locator(`[data-check="${key}"]`);
  // An opaque origin: no storage, no cookies, no reach into Nido's page.
  await expect(check("origin")).toHaveText("null");
  await expect(check("storage")).toHaveText("blocked");
  await expect(check("cookie")).toHaveText("blocked");
  await expect(check("parent")).toHaveText("blocked");
  await expect(check("top")).toHaveText("blocked");
  // No requests out, to Nido's API or anywhere else, and no dialogs.
  await expect(check("fetch-nido")).toHaveText("blocked");
  await expect(check("fetch-outside")).toHaveText("blocked");
  await expect(check("image")).toHaveText("blocked");
  await expect(check("alert")).toHaveText("done");
  expect(dialogs).toEqual([]);
  expect(outsideRequests).toEqual([]);
});

test("keeps the frame on its file when a link, a location change or a form tries to leave", async ({
  page,
  nido,
}) => {
  const outsideRequests: string[] = [];
  await page.context().route(`${OUTSIDE}**`, async (route) => {
    outsideRequests.push(route.request().url());
    await route.abort();
  });
  const newPages: string[] = [];
  page.context().on("page", (opened) => newPages.push(opened.url()));

  const frame = await openSealedCheck(page, nido);
  const home = frame.url();
  const appUrl = page.url();
  // Every address the sealed frame commits to, in order.
  const visited: string[] = [];
  page.on("framenavigated", (navigated) => {
    if (navigated === frame) visited.push(navigated.url());
  });

  // A form post, the top window and a new window are refused outright. The last click's link
  // does navigate, so anything these three started would show up before it.
  for (const leave of ["#post", "#top-link", "#window-link", "#outside-link"]) {
    await frame.locator(leave).click();
  }
  await expect.poll(() => visited.at(-1)).toBe(home);
  expect(visited[0]).toMatch(/^chrome-error:/);

  for (const leave of ["#nido-link", "#move", "#outside-link"]) {
    visited.length = 0;
    await frame.locator(leave).click();
    // The holder's policy blocks the load, so the browser shows its own page there, and the
    // frame goes back to its file. The other site, or Nido, never loads in it.
    await expect.poll(() => visited.at(-1), { message: leave }).toBe(home);
    expect(visited.slice(0, -1), leave).toEqual(["chrome-error://chromewebdata/"]);
    await expect(frame.locator("#ran")).toHaveText("Script ran");
  }

  expect(page.url()).toBe(appUrl);
  expect(newPages).toEqual([]);
  expect(outsideRequests).toEqual([]);
});

test("says why the file stayed, and opens it sealed in a new tab", async ({ page, nido }) => {
  await page.context().route(`${OUTSIDE}**`, (route) => route.abort());
  const frame = await openSealedCheck(page, nido);
  const home = frame.url();
  const notice = page
    .getByRole("status")
    .filter({ hasText: "Unable to open links from HTML previews" });
  await expect(notice).toHaveCount(0);

  await frame.locator("#outside-link").click();
  await expect(notice).toHaveText(
    /Unable to open links from HTML previews in Nido\. Open this file in your browser to enable links\./,
  );
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);

  await frame.locator("#move").click();
  const opened = page.context().waitForEvent("page");
  await notice.getByRole("link", { name: "Open in browser" }).click();
  const tab = await opened;
  // The new tab holds the file's sealed page, still cut off from Nido, with no way back to it.
  await expect(tab).toHaveURL(home);
  await expect(tab.locator('[data-check="origin"]')).toHaveText("null");
  await expect(tab.locator('[data-check="fetch-nido"]')).toHaveText("blocked");
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tab.close();
});

test("fills the whole area under the bar with the HTML file", layout, async ({ page, nido }) => {
  await openSealedCheck(page, nido);
  const holder = page.locator(`iframe[title="${FILE}"]`);
  // Its wrapper, which holds the notice too, sits in the area that scrolls under the breadcrumbs
  // and the mode buttons.
  const [frame, area] = await Promise.all([
    holder.boundingBox(),
    holder.locator("xpath=../..").boundingBox(),
  ]);
  expect(frame).toEqual(area);
  expect(frame?.height).toBeGreaterThan(0);
});

test(
  "fills the same area with one placeholder while the HTML file loads",
  layout,
  async ({ page, nido }) => {
    await openSealedCheck(page, nido);
    // The item's own answer waits until released, so the loading page stays.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/v1/items/**", async (route) => {
      await held;
      await route.continue();
    });
    await page.reload();
    const placeholder = page.locator("[data-fills-area]");
    await expect(placeholder.locator('[data-slot="skeleton"]')).toBeVisible();
    // It takes the whole area under the bar, with no space kept for a scrollbar.
    const [box, area] = await Promise.all([
      placeholder.boundingBox(),
      placeholder.locator("xpath=..").boundingBox(),
    ]);
    expect(box).toEqual(area);
    // The loading bar along its top edge, with it.
    await expect(placeholder.locator('[data-slot="loading-bar"]')).toBeAttached();
    await expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(1);

    release();
    const holder = page.locator(`iframe[title="${FILE}"]`);
    await expect(holder).toBeVisible();
    expect(await holder.boundingBox()).toEqual(box);
    await expect(page.locator('[data-slot="loading-bar"]')).toHaveCount(0);
  },
);

test("seals an HTML file opened from its sealed route on its own", async ({ page, nido }) => {
  await page.goto(sealedUrl(nido));
  await expect(page.locator("#ran")).toHaveText("Script ran");
  await expect(page.locator('[data-check="origin"]')).toHaveText("null");
  await expect(page.locator('[data-check="storage"]')).toHaveText("blocked");
  await expect(page.locator('[data-check="fetch-nido"]')).toHaveText("blocked");
});

test("with Block scripts, shows the file's layout and text but runs none of its script", async ({
  page,
  nido,
  request,
}) => {
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Editor" }).click();
  await settings.getByRole("radio", { name: "Block scripts" }).click();
  await expect(settings.getByRole("radio", { name: "Block scripts" })).toBeChecked();
  await page.keyboard.press("Escape");
  try {
    const frame = await openSealedCheck(page, nido);
    await expect(frame.locator("#layout")).toHaveCSS("color", "rgb(0, 128, 0)");
    await expect(frame.locator("#ran")).toBeEmpty();
    await expect(frame.locator("[data-check]")).toHaveCount(0);
  } finally {
    await request.patch(`${nido.webUrl}/v1/settings`, {
      data: { unset: ["preview.htmlScripts"] },
    });
  }
});
