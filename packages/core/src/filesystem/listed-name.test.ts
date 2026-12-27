import { describe, expect, test } from "bun:test";
import { listedName, listedPath } from "./listed-name.js";

const listing = (...names: string[]) => ({ readdir: async () => names });

describe("listedName", () => {
  test("returns the listed name when only the case or Unicode form differs", async () => {
    expect(await listedName(listing("Photo.png"), "x", "photo.png")).toBe("Photo.png");
    expect(await listedName(listing("Cafe\u0301.txt"), "x", "Caf\u00e9.txt")).toBe(
      "Cafe\u0301.txt",
    );
  });

  test("prefers an exact match when two names differ only in case", async () => {
    expect(await listedName(listing("A.txt", "a.txt"), "x", "a.txt")).toBe("a.txt");
  });

  test("keeps the supplied name if the folder is unreadable or no unique match exists", async () => {
    expect(await listedName(listing("other.txt"), "x", "a.txt")).toBe("a.txt");
    expect(await listedName(listing("A.txt", "a.TXT"), "x", "a.txt")).toBe("a.txt");
    const missing = { readdir: () => Promise.reject(new Error("ENOENT")) };
    expect(await listedName(missing, "x", "a.txt")).toBe("a.txt");
  });
});

describe("listedPath", () => {
  // Model the folder listings after `Photos` was renamed to `photos`.
  const folders: Record<string, string[]> = {
    root: ["photos", "notes.txt"],
    "root/photos": ["a.txt", "Trip"],
    "root/photos/Trip": ["IMG_1.JPG"],
  };
  const disk = {
    readdir: async (folder: string) => {
      const names = folders[folder.replaceAll("\\", "/")];
      if (!names) throw new Error("ENOENT");
      return names;
    },
  };

  test("looks up every folder above the item, not only its own name", async () => {
    expect(await listedPath(disk, "root", "Photos/a.txt")).toBe("photos/a.txt");
    expect(await listedPath(disk, "root", "PHOTOS/trip/img_1.jpg")).toBe("photos/Trip/IMG_1.JPG");
  });

  test("keeps the names below a folder that isn't there", async () => {
    expect(await listedPath(disk, "root", "Photos/gone/a.txt")).toBe("photos/gone/a.txt");
    expect(await listedPath(disk, "root", ".")).toBe(".");
  });
});
