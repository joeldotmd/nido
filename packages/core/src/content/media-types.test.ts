import { describe, expect, test } from "bun:test";
import { mediaInfoFor } from "./media-types.js";

describe("media types by name", () => {
  test("shows images, PDFs, audio and video in the Preview", () => {
    expect(mediaInfoFor("photo.PNG")).toEqual({
      mediaType: "image/png",
      preview: "image",
      text: false,
    });
    expect(mediaInfoFor("report.pdf").preview).toBe("pdf");
    expect(mediaInfoFor("song.ogg").preview).toBe("audio");
    expect(mediaInfoFor("clip.webm").preview).toBe("video");
  });

  test("treats SVG and HTML as text with their own Preview", () => {
    expect(mediaInfoFor("logo.svg")).toEqual({
      mediaType: "image/svg+xml",
      preview: "svg",
      text: true,
    });
    expect(mediaInfoFor("index.htm")).toEqual({
      mediaType: "text/html",
      preview: "html",
      text: true,
    });
  });

  test("shows text and code as text, including files known by name", () => {
    for (const name of [
      "notes.txt",
      "data.csv",
      "clip.vtt",
      "index.ts",
      "config.yml",
      ".env",
      ".env.local",
      ".gitignore",
      ".gitattributes",
      "Dockerfile",
      "Dockerfile.dev",
      "web.dockerfile",
    ]) {
      expect(mediaInfoFor(name)).toMatchObject({ preview: "text", text: true });
    }
    expect(mediaInfoFor("data.csv").mediaType).toBe("text/csv");
    // A captions track only loads when served as text/vtt.
    expect(mediaInfoFor("clip.VTT").mediaType).toBe("text/vtt");
  });

  test("shows anything else as text, served as bytes", () => {
    for (const name of ["README", "Makefile", "todo.xyz", "archive.zip", "image.", ".hidden"]) {
      expect(mediaInfoFor(name)).toEqual({
        mediaType: "application/octet-stream",
        preview: "text",
        text: true,
      });
    }
  });
});
