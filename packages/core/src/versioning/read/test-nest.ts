import { createHash } from "node:crypto";
import type { HistoryKind } from "../save-rules.js";
import { changedFiles, type FileChange, type FileSide } from "./changed-files.js";
import type { SavedVersion } from "./saved-version.js";
import type { NestVersions } from "./version-lookup.js";

/** Each file's content by its path. `text #ID` is a file with an ID. */
export type InventedFiles = Record<string, string>;

export type InventedSave = {
  /** Moves that Git guesses, by the new path. It finds equal contents by itself. */
  guess?: Record<string, string>;
  /** Files that a rule left out, by their path. */
  left?: Record<string, string>;
  /** ID records: the item's path by its ID, and where the record had it before. */
  records?: Record<string, { path: string; from?: string }>;
  /** The device-only folder. `Private` when left out. */
  privateFolder?: string;
  /** Only this history is written. */
  only?: HistoryKind;
};

const sha = (text: string) => createHash("sha1").update(text).digest("hex");
export const objectOf = (text: string) => sha(`blob ${Buffer.byteLength(text)}\0${text}`);

function side(files: InventedFiles, path: string): FileSide | null {
  const content = files[path];
  if (content === undefined) return null;
  const [text = "", id] = content.split(" #");
  const file: FileSide = { path, object: objectOf(text), size: text.length, link: false };
  if (id !== undefined) file.id = id;
  return file;
}

/** The versions of a Nest without any real files. What's in `Private/` is device-only. */
export class TestNest {
  readonly versions: NestVersions = { main: [], "device-only": [] };
  private readonly saved: Record<HistoryKind, InventedFiles> = { main: {}, "device-only": {} };
  private saves = 0;

  /** Saves the Nest with exactly these files, a minute after the last save. */
  save(files: InventedFiles, options: InventedSave = {}): this {
    this.saves += 1;
    const isPrivate = (path: string) => path.startsWith(`${options.privateFolder ?? "Private"}/`);
    for (const history of ["device-only", "main"] as const) {
      if (options.only && options.only !== history) continue;
      const own = Object.entries(files).filter(
        ([path]) => isPrivate(path) === (history === "device-only"),
      );
      this.write(history, Object.fromEntries(own), options);
    }
    return this;
  }

  /** Joins an older history, as if another program had written it. */
  join(older: TestNest): this {
    const { main } = this.versions;
    const parents = [main.at(-1)?.id ?? "", older.versions.main.at(-1)?.id ?? ""];
    const joined = this.version("joined", parents);
    main.unshift(...older.versions.main);
    main.push(joined);
    return this;
  }

  /** The IDs of the versions, by the number of the save. */
  id(save: number, history: HistoryKind = "main"): string {
    return sha(`${history} ${save} ${this.name}`);
  }

  constructor(
    private readonly name = "nido",
    private readonly startHour = 9,
  ) {}

  private version(id: string, parents: string[]): SavedVersion {
    const time = new Date(Date.UTC(2026, 10, 10, this.startHour, this.saves)).toISOString();
    return {
      v: 1,
      id,
      parents,
      time,
      name: "Saved changes",
      save: `save ${this.saves}`,
      files: [],
    };
  }

  private write(history: HistoryKind, files: InventedFiles, options: InventedSave): void {
    const { guess = {}, left = {}, records = {} } = options;
    const before = this.saved[history];
    const removed = new Set(Object.keys(before).filter((path) => files[path] === undefined));
    const changes: FileChange[] = [];
    for (const path of Object.keys(files)) {
      if (files[path] === before[path]) continue;
      const after = side(files, path);
      const equal = [...removed].find((one) => side(before, one)?.object === after?.object);
      const from = before[path] === undefined ? (guess[path] ?? equal) : undefined;
      if (from !== undefined && removed.delete(from)) {
        changes.push({ before: side(before, from), after, isMove: true });
      } else changes.push({ before: side(before, path), after, isMove: false });
    }
    for (const path of removed) {
      changes.push({ before: side(before, path), after: null, isMove: false });
    }
    const version = this.version(this.id(this.saves, history), []);
    const parent = this.versions[history].at(-1);
    if (parent) version.parents.push(parent.id);
    version.files = changedFiles(changes);
    for (const file of version.files) {
      const rule = left[file.path];
      if (file.what === "deleted" && rule !== undefined) file.left = rule;
    }
    for (const [id, record] of Object.entries(history === "main" ? records : {})) {
      const text = JSON.stringify(record);
      version.files.push({
        path: `.nido/content/${id}.json`,
        what: "changed",
        object: objectOf(text),
        size: text.length,
        record: { id, ...record },
      });
    }
    if (version.files.length === 0) return;
    this.saved[history] = files;
    this.versions[history].push(version);
  }
}
