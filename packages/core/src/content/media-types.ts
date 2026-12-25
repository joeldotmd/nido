import type { PreviewKind } from "./content-contract.js";

export type MediaInfo = {
  mediaType: string;
  /** How the Preview mode shows the file. */
  preview: PreviewKind;
  /** Whether the file is text, so the Source mode can show it. */
  text: boolean;
};

const TEXT = "text/plain";

// Text and code files that show as text.
const TEXT_TYPES: Record<string, string> = {
  txt: TEXT,
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  vtt: "text/vtt",
  ts: "text/typescript",
  tsx: "text/typescript",
  js: "text/javascript",
  jsx: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  py: "text/x-python",
  sh: "text/x-shellscript",
  sql: "application/sql",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  xml: "application/xml",
  ini: TEXT,
  conf: TEXT,
  config: TEXT,
};

const MEDIA_TYPES: Record<string, { mediaType: string; preview: PreviewKind }> = {
  png: { mediaType: "image/png", preview: "image" },
  jpg: { mediaType: "image/jpeg", preview: "image" },
  jpeg: { mediaType: "image/jpeg", preview: "image" },
  gif: { mediaType: "image/gif", preview: "image" },
  webp: { mediaType: "image/webp", preview: "image" },
  avif: { mediaType: "image/avif", preview: "image" },
  bmp: { mediaType: "image/bmp", preview: "image" },
  ico: { mediaType: "image/vnd.microsoft.icon", preview: "image" },
  pdf: { mediaType: "application/pdf", preview: "pdf" },
  mp3: { mediaType: "audio/mpeg", preview: "audio" },
  m4a: { mediaType: "audio/mp4", preview: "audio" },
  ogg: { mediaType: "audio/ogg", preview: "audio" },
  oga: { mediaType: "audio/ogg", preview: "audio" },
  opus: { mediaType: "audio/ogg", preview: "audio" },
  wav: { mediaType: "audio/wav", preview: "audio" },
  flac: { mediaType: "audio/flac", preview: "audio" },
  mp4: { mediaType: "video/mp4", preview: "video" },
  m4v: { mediaType: "video/mp4", preview: "video" },
  webm: { mediaType: "video/webm", preview: "video" },
  ogv: { mediaType: "video/ogg", preview: "video" },
  mov: { mediaType: "video/quicktime", preview: "video" },
};

/** The media type of a file the rule doesn't know by name. */
export const UNKNOWN_MEDIA_TYPE = "application/octet-stream";

// Serve unknown types as bytes. Try a text preview first and fall back to the file card for binary
// content.
const UNKNOWN: MediaInfo = { mediaType: UNKNOWN_MEDIA_TYPE, preview: "text", text: true };

function textFile(mediaType: string): MediaInfo {
  return { mediaType, preview: "text", text: true };
}

/** The text after a name's last dot, or "" when there's none. A leading dot (`.hidden`) isn't one. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : "";
}

/** A file's media type and how it shows, from its name alone. Never reads the file. */
export function mediaInfoFor(name: string): MediaInfo {
  const lower = name.toLowerCase();
  // Files known by name: `.env`, `.env.local`, `.gitignore`, `Dockerfile`, `Dockerfile.dev`,
  // `app.dockerfile`.
  if (lower === ".env" || lower.startsWith(".env.") || lower.startsWith(".git")) {
    return textFile(TEXT);
  }
  if (lower === "dockerfile" || lower.startsWith("dockerfile.") || lower.endsWith(".dockerfile")) {
    return textFile(TEXT);
  }

  const extension = fileExtension(lower);
  if (extension === "svg") return { mediaType: "image/svg+xml", preview: "svg", text: true };
  if (extension === "html" || extension === "htm") {
    return { mediaType: "text/html", preview: "html", text: true };
  }
  const textType = TEXT_TYPES[extension];
  if (textType) return textFile(textType);
  const media = MEDIA_TYPES[extension];
  return media ? { ...media, text: false } : UNKNOWN;
}
