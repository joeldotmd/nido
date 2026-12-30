// Put each marker on its own HTML comment line (`<!-- nido:<name> key=value … -->`) so Pages hide
// it. Encode each value as a bare word if possible and as JSON otherwise. `escapeText` escapes
// marker-like lines in user and agent text, so text a person or an agent wrote never holds a
// marker.

export type MarkerValue = string | number | boolean | null | MarkerValue[] | MarkerObject;
type MarkerObject = { [key: string]: MarkerValue };
export type Marker = { name: string; values: Record<string, MarkerValue> };

const MARKER_LINE = /^<!-- nido:([a-z]+)((?: .*)?) -->$/;
const MARKER_KEY = / ([a-z][a-z-]*)=/y;
const BARE_VALUE = /^[A-Za-z0-9._:+-]+$/;
// A line that starts like a marker, with any number of backslashes before `nido:`.
const MARKER_START = /^(\s*<!--\s*)(\\*nido:)/;
const ESCAPED_MARKER_START = /^(\s*<!--\s*)\\(\\*nido:)/;

/**
 * The marker's line. Null values are left out. JSON never holds `>`, so no value can end the
 * comment early.
 */
export function markerLine(name: string, values: Record<string, MarkerValue | undefined> = {}) {
  const parts = [`nido:${name}`];
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) continue;
    const bare = typeof value === "string" && BARE_VALUE.test(value);
    parts.push(`${key}=${bare ? value : JSON.stringify(value).replaceAll(">", "\\u003e")}`);
  }
  return `<!-- ${parts.join(" ")} -->`;
}

/** The marker on `line`, or null when the line isn't one. Throws on a marker it can't read. */
export function parseMarkerLine(line: string): Marker | null {
  const match = MARKER_LINE.exec(line);
  if (!match) return null;
  const [, name = "", rest = ""] = match;
  const values: Record<string, MarkerValue> = {};
  let at = 0;
  while (at < rest.length) {
    MARKER_KEY.lastIndex = at;
    const key = MARKER_KEY.exec(rest);
    if (!key?.[1]) throw new Error(`The marker \`nido:${name}\` can't be read.`);
    at += key[0].length;
    const end = valueEnd(rest, at);
    const raw = rest.slice(at, end);
    const value: unknown = /^["[{]/.test(raw) ? JSON.parse(raw) : raw;
    if (typeof value !== "string" && !isMarkerValue(value))
      throw new Error(`The marker \`nido:${name}\` can't be read.`);
    values[key[1]] = value;
    at = end;
  }
  return { name, values };
}

function isMarkerValue(value: unknown): value is MarkerValue {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isMarkerValue);
  return typeof value === "object" && Object.values(value).every(isMarkerValue);
}

/** Where the value starting at `start` ends: a bare word ends at a space; JSON when it closes. */
function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first !== '"' && first !== "[" && first !== "{") {
    const space = text.indexOf(" ", start);
    return space === -1 ? text.length : space;
  }
  let depth = 0;
  let inString = false;
  for (let at = start; at < text.length; at++) {
    const char = text[at];
    if (inString) {
      if (char === "\\") at++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "[" || char === "{") depth++;
    else if (char === "]" || char === "}") depth--;
    if (!inString && depth === 0) return at + 1;
  }
  throw new Error("A marker's value isn't closed.");
}

/**
 * `text` with one more backslash before `nido:` on each line that starts like a marker, so no
 * line of it reads as one. `unescapeText` takes it away again.
 */
export function escapeText(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(MARKER_START, "$1\\$2"))
    .join("\n");
}

export function unescapeText(text: string): string {
  if (!text.includes("\\nido:")) return text;
  return text
    .split("\n")
    .map((line) => line.replace(ESCAPED_MARKER_START, "$1$2"))
    .join("\n");
}

/** One line: line breaks become spaces, for titles, headings and step lines. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}
