import { describe, expect, it } from "vitest";
import {
  carriesFiles,
  droppedUpload,
  takeDrop,
  type DroppedEntry,
  type DroppedFileEntry,
  type DroppedFolderEntry,
} from "./dropped-files";

const fileEntry = (name: string, text = name): DroppedFileEntry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (done) => done(new File([text], name)),
});

/** A folder whose reader gives its entries two at a time, then nothing, as browsers do. */
const folderEntry = (name: string, inside: DroppedEntry[]): DroppedFolderEntry => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader() {
    let at = 0;
    return {
      readEntries(done) {
        done(inside.slice(at, at + 2));
        at += 2;
      },
    };
  },
});

const paths = (upload: Awaited<ReturnType<typeof droppedUpload>>) =>
  upload.entries.map((entry) => entry.path).sort();

describe("droppedUpload", () => {
  it("makes each dropped file an item", async () => {
    const upload = await droppedUpload([fileEntry("a.txt"), new File(["b"], "b.txt")]);
    expect(upload.items).toEqual([
      { name: "a.txt", kind: "file" },
      { name: "b.txt", kind: "file" },
    ]);
    expect(paths(upload)).toEqual(["a.txt", "b.txt"]);
  });

  it("reads a dropped folder whole, past the reader's first batch, with nested folders", async () => {
    const photos = folderEntry("photos", [
      fileEntry("1.png"),
      fileEntry("2.png"),
      fileEntry("3.png"),
      folderEntry("old", [fileEntry("0.png")]),
    ]);
    const upload = await droppedUpload([photos, fileEntry("notes.md")]);
    expect(upload.items).toEqual([
      { name: "photos", kind: "folder" },
      { name: "notes.md", kind: "file" },
    ]);
    expect(paths(upload)).toEqual([
      "notes.md",
      "photos/1.png",
      "photos/2.png",
      "photos/3.png",
      "photos/old/0.png",
    ]);
  });

  it("leaves out an empty folder, which holds no file to send", async () => {
    const upload = await droppedUpload([folderEntry("empty", []), fileEntry("a.txt")]);
    expect(upload.items).toEqual([{ name: "a.txt", kind: "file" }]);
  });
});

describe("takeDrop and carriesFiles", () => {
  it("takes each file item's entry, or its file where the browser gives no entry", () => {
    const entry = fileEntry("a.txt");
    const plain = new File(["b"], "b.txt");
    const transfer = {
      types: ["Files"],
      items: [
        { kind: "file", webkitGetAsEntry: () => entry, getAsFile: () => null },
        { kind: "file", webkitGetAsEntry: () => null, getAsFile: () => plain },
        { kind: "string", webkitGetAsEntry: () => null, getAsFile: () => null },
      ],
    };
    expect(takeDrop(transfer)).toEqual([entry, plain]);
    expect(carriesFiles(transfer)).toBe(true);
    expect(carriesFiles({ types: ["text/plain"] })).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });
});
