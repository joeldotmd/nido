import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { refreshNestCatalog } from "@nido/core";
import { editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/** Marks the Page's editor, so a check after can tell it's the same one, not one built again. */
const markEditor = (page: Page) =>
  page.evaluate(`(() => {
    document.querySelector(".nido-page-content .ProseMirror").nidoStays = true;
  })()`);

const sameEditor = (page: Page) =>
  page.evaluate(`document.querySelector(".nido-page-content .ProseMirror")?.nidoStays === true`);

/**
 * Runs `move`, which moves the Page's file to `to`, and waits for the Page to be read there: at its
 * folder and name, as a read where it was has the same name after a move to another folder.
 */
async function movedTo(page: Page, to: string, move: () => Promise<void>) {
  const there = to.split("/").slice(-2).join("/");
  const readThere = page.waitForResponse(
    (response) =>
      response.url().includes("/items/document?") &&
      (new URL(response.url()).searchParams.get("path") ?? "").endsWith(there),
  );
  await move();
  await readThere;
}

/** Puts the focus back in the editor without moving its cursor, as after a rename in the bar. */
const focusEditor = (page: Page) =>
  page.evaluate(
    `document.querySelector(".nido-page-content .ProseMirror").editor.commands.focus()`,
  );

/**
 * Types, moves the file (on disk, unless `move` does it another way), and types again: the editor
 * is the one it was, the cursor stays where the typing left it, undo still takes back the last
 * words, and what's typed is saved in the moved file.
 */
async function typeAcrossMove(
  page: Page,
  from: string,
  to: string,
  move: () => Promise<void> = () => rename(from, to),
) {
  await endOf(page, "Second line.");
  await page.keyboard.type(" Before.");
  await saved(page, from);
  await markEditor(page);

  await movedTo(page, to, move);
  const before = { text: "Second line. Before.", offset: 20 };
  expect(await editorSelection(page)).toEqual({ from: before, to: before });
  await focusEditor(page);
  // After a rename from the menu, the focus comes back from its field: a key before is lost.
  await expect(page.locator(".nido-page-content .ProseMirror")).toBeFocused();
  await page.keyboard.type(" After.");
  const end = { text: "Second line. Before. After.", offset: 27 };
  expect(await editorSelection(page)).toEqual({ from: end, to: end });
  expect(await sameEditor(page)).toBe(true);
  await expect.poll(() => readFile(to, "utf8")).toContain("Second line. Before. After.\n");
  await expect(stat(from)).rejects.toThrow();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".nido-page-content p", { hasText: "Second line." })).not.toHaveText(
    "Second line. Before. After.",
  );
  expect(await sameEditor(page)).toBe(true);
}

test("a Page renamed on disk while typing keeps its editor, and the text goes to the renamed file", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(
    page,
    nido,
    "renamed-while-typing",
    "First line.\n\nSecond line.\n",
  );
  await typeAcrossMove(page, file, nido.at("inbox", "renamed-while-typing", "renamed notes.md"));
});

test("a Page moved to another folder while typing keeps its editor, its links going from there", async ({
  page,
  nido,
}) => {
  const folder = nido.at("inbox", "moved-while-typing");
  await mkdir(`${folder}/elsewhere`, { recursive: true });
  for (const at of [folder, `${folder}/elsewhere`]) {
    await writeFile(`${at}/other.md`, "Other.\n");
    await writeFile(`${at}/pic.png`, "");
  }
  const { file } = await openPage(
    page,
    nido,
    "moved-while-typing",
    "First line.\n\nSecond line.\n\nSee [Other](other.md) and ![Pic](pic.png).\n",
  );
  const content = page.locator(".nido-page-content .ProseMirror");
  await expect(content.getByRole("link", { name: "Other" })).toHaveAttribute(
    "data-path",
    "inbox/moved-while-typing/other.md",
  );
  await typeAcrossMove(page, file, `${folder}/elsewhere/notes.md`);
  await expect(content.getByRole("link", { name: "Other" })).toHaveAttribute(
    "data-path",
    "inbox/moved-while-typing/elsewhere/other.md",
  );
  await expect(content.locator("img")).toHaveAttribute(
    "src",
    /moved-while-typing%2Felsewhere%2Fpic\.png|moved-while-typing\/elsewhere\/pic\.png/u,
  );
});

test("a Page in a Git repository renamed from its menu while typing keeps its editor", async ({
  page,
  nido,
}) => {
  // A `.git` makes the folder a repository: its files' IDs are kept outside them.
  await mkdir(nido.at("inbox", "git-renamed", ".git"), { recursive: true });
  const file = nido.at("inbox", "git-renamed", "notes.md");
  await writeFile(file, "First line.\n\nSecond line.\n");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "git-renamed", "notes.md");
  await expect(page).toHaveURL(/\/p\/notes-md-[0-9a-f]{32}/);
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();

  const to = nido.at("inbox", "git-renamed", "renamed notes.md");
  await typeAcrossMove(page, file, to, async () => {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const field = page.getByRole("textbox", { name: "Name" });
    await field.fill("renamed notes.md");
    await field.press("Enter");
  });
  expect(await readFile(to, "utf8")).not.toMatch(/^\s*id: /m);
});

test("a Page in a Git repository renamed on disk is followed, and what's typed goes to the renamed file", async ({
  page,
  nido,
}) => {
  // Inside a repository, the Page's ID is only in Nido's records, which the catalog moves along.
  const from = nido.at("code/app/GUIDE.md");
  const to = nido.at("code/app/MANUAL.md");
  await writeFile(from, "First line.\n\nSecond line.\n");
  // What the daemon does after a change on disk; journeys run without it.
  await refreshNestCatalog(nido.personal.path, { source: "daemon" });
  await page.goto(nido.nestPath);
  await openInExplorer(page, "code", "app", "GUIDE.md");
  await expect(page).toHaveURL(/\/p\/GUIDE-md-[0-9a-f]{32}/);
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();

  await movedTo(page, to, () => rename(from, to));
  await endOf(page, "Second line.");
  await page.keyboard.type(" After.");
  await expect.poll(() => saved(page, to)).toContain("Second line. After.\n");
  await expect(stat(from)).rejects.toThrow();
});
