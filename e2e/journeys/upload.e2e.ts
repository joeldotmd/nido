import { mkdir, readFile, rm } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/** Opens Contents' +, picks Upload files and chooses `name` with `text` in it. */
async function uploadFile(page: Page, name: string, text: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Upload files" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
}

test("uploads a file into the folder shown, Keep both saves a second, and the folder downloads as a zip", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("resources/upload-here"), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "upload-here");

    await uploadFile(page, "notes.txt", "first");
    await expect(
      page.getByRole("dialog", { name: "Uploaded “notes.txt” to “upload-here”" }),
    ).toBeVisible();
    // The folder reloads with it.
    await expect(page.getByRole("link", { name: /notes\.txt/ })).toBeVisible();
    expect(await readFile(nido.at("resources/upload-here/notes.txt"), "utf8")).toBe("first");

    await uploadFile(page, "notes.txt", "second");
    const clash = page.getByRole("dialog", { name: "File already exists" });
    await expect(clash).toContainText("A file named “notes.txt” already exists in");
    await clash.getByRole("button", { name: "Keep both" }).click();
    await expect(page.getByRole("link", { name: /notes \(2\)\.txt/ })).toBeVisible();
    expect(await readFile(nido.at("resources/upload-here/notes.txt"), "utf8")).toBe("first");
    expect(await readFile(nido.at("resources/upload-here/notes (2).txt"), "utf8")).toBe("second");

    // The folder downloads as a zip, from its More actions.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe("upload-here.zip");
  } finally {
    await rm(nido.at("resources/upload-here"), { recursive: true, force: true });
  }
});
