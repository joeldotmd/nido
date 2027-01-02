import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { createId, createNidoPageDocument } from "@nido/core";
import {
  canLockFolders,
  saveTestVersion,
  temporaryLocatorEnv,
  useTemporaryHome,
} from "@nido/core/testing";
import { versioningRoot } from "@nido/core/versioning";
import { configureCliColor } from "../ui/style.js";
import { type LookBack, type LookBackDeps, runLookBack } from "./versions-look-back.js";

// Each save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(120_000);

let root: string;
let home: string;
let nest: string;
let nestId: string;
let env: Record<string, string>;

const inNest = (path: string) => join(nest, ...path.split("/"));
async function write(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(inNest(path)), { recursive: true });
  await writeFile(inNest(path), content);
}
async function move(from: string, to: string): Promise<void> {
  await mkdir(dirname(inNest(to)), { recursive: true });
  await rename(inNest(from), inNest(to));
}
const useHistory = (versionHistory: unknown) =>
  write(
    ".nido/nest.json",
    JSON.stringify({
      version: 1,
      id: nestId,
      displayName: "Personal",
      purpose: "personal",
      versionHistory,
    }),
  );
const save = (minute: number) =>
  saveTestVersion(home, nest, new Date(Date.UTC(2026, 10, 10, 9, minute)));

beforeEach(async () => {
  configureCliColor("never");
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-cli-look-back-")));
  home = join(root, "home");
  nest = join(home, "nests", "personal");
  nestId = createId();
  await useHistory({ enabled: true });
  await mkdir(join(home, ".nido"), { recursive: true });
  const nests = [{ id: nestId, slug: "personal", path: "nests/personal" }];
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home);
});
afterEach(() => rm(root, { recursive: true, force: true }));

type Request =
  | Partial<Extract<LookBack, { action: "list" }>>
  | (Partial<Extract<LookBack, { action: "show" }>> & { action: "show" })
  | (Partial<Extract<LookBack, { action: "diff" }>> & { action: "diff" });

async function run(request: Request, deps: Partial<LookBackDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const bytes: Buffer[] = [];
  const full: LookBack =
    request.action === "show"
      ? { version: "", path: undefined, ...request }
      : request.action === "diff"
        ? { version: "", path: undefined, against: "current", ...request }
        : { path: undefined, deleted: false, limit: 100, ...request, action: "list" };
  const ok = await runLookBack(full, {
    cwd: nest,
    env,
    nest: null,
    write: (content) => void bytes.push(Buffer.from(content)),
    page: async (lines, { headerLines = [] }) => void out.push(...headerLines, ...lines),
    printError: (line) => void err.push(line),
    isTerminal: true,
    timeZone: "UTC",
    ...deps,
  });
  // The IDs differ in each run.
  return { ok, out: out.map((line) => line.trimEnd()), err, bytes: Buffer.concat(bytes) };
}
const printed = (...out: string[]) => ({ ok: true, out, err: [], bytes: Buffer.alloc(0) });
const refused = (...err: string[]) => ({ ok: false, out: [], err, bytes: Buffer.alloc(0) });

/** The last lines under each list of versions. */
const OPEN_ONE = ["", "Run `nido versions show <version>` to see what changed."];

/** The version IDs of the Nest, the oldest first. */
async function ids(): Promise<string[]> {
  const { out } = await run({});
  return out.flatMap((line) => /^\| {2}Saved changes {2}([0-9a-f]{8})$/.exec(line)?.[1] ?? []);
}

describe("a file that was edited, moved and deleted", () => {
  let version: string[];
  beforeEach(async () => {
    await write("plan.txt", "one\ntwo\n");
    await write("b.txt", "b\n");
    await save(1);
    await write("plan.txt", "one\n2\n");
    await save(2);
    await move("plan.txt", "work/plan.txt");
    await save(3);
    await rm(inNest("work/plan.txt"));
    await save(4);
    version = await ids();
  });

  test("lists the Nest's versions, the oldest first", async () => {
    expect(version).toHaveLength(4);
    const { out } = await run({ limit: 2 });
    expect(out).toEqual([
      "Versions",
      "The newest 2 of 4 versions",
      "",
      "o Nov 10, 2026, 9:03:00 AM UTC",
      `|  Saved changes  ${version[2]}`,
      "|  1 file moved",
      "`  studio",
      "",
      "o Nov 10, 2026, 9:04:00 AM UTC",
      `|  Saved changes  ${version[3]}`,
      "|  1 file deleted",
      "`  studio",
      ...OPEN_ONE,
    ]);
  });

  test("lists the file's versions by its old path and by its last one", async () => {
    const lines = [
      "4 versions",
      "",
      "o Nov 10, 2026, 9:01:00 AM UTC",
      `|  Added plan.txt  ${version[0]}`,
      "|  plan.txt",
      "`  studio",
      "",
      "o Nov 10, 2026, 9:02:00 AM UTC",
      `|  Changed plan.txt  ${version[1]}`,
      "|  plan.txt",
      "`  studio",
      "",
      "o Nov 10, 2026, 9:03:00 AM UTC",
      `|  Moved plan.txt  ${version[2]}`,
      "|  plan.txt → work/plan.txt",
      "`  studio",
      "",
      "o Nov 10, 2026, 9:04:00 AM UTC",
      `|  Deleted plan.txt  ${version[3]}`,
      "|  work/plan.txt",
      "`  studio",
      ...OPEN_ONE,
    ];
    expect(await run({ path: "plan.txt" })).toEqual(printed("Versions  plan.txt", ...lines));
    expect(await run({ path: "../plan.txt" }, { cwd: inNest("work") })).toEqual(
      printed("Versions  plan.txt", ...lines),
    );
    expect(await run({ path: "work/plan.txt" })).toEqual(
      printed("Versions  work/plan.txt", ...lines),
    );
  });

  test("lists deleted items, and says so when there are none", async () => {
    expect(await run({ deleted: true })).toEqual(
      printed(
        "Deleted items",
        "1 deleted item",
        "",
        "o Nov 10, 2026, 9:04:00 AM UTC",
        "|  Deleted plan.txt",
        "|  work/plan.txt",
        `\`  Last version: ${version[2]}`,
      ),
    );
    expect(await run({ deleted: true, path: "b.txt" })).toEqual(
      printed("No deleted items in `b.txt`."),
    );
  });

  test("shows a version, and the file as it was", async () => {
    const [first = "", second = "", third = "", fourth = ""] = version;
    expect(await run({ action: "show", version: third })).toEqual(
      printed(
        "Saved changes",
        "",
        `Version: ${third}`,
        "Time:    Nov 10, 2026, 9:03:00 AM UTC",
        "Device:  studio",
        "",
        "Moved  plan.txt → work/plan.txt",
      ),
    );
    expect(await run({ action: "show", version: first.slice(0, 7), path: "plan.txt" })).toEqual(
      printed("one", "two"),
    );
    // Its last path, in a version where it was somewhere else.
    expect(await run({ action: "show", version: second, path: "work/plan.txt" })).toEqual({
      ...printed("one", "2"),
      err: ["`work/plan.txt` was at `plan.txt` in this version."],
    });
    expect(await run({ action: "show", version: fourth, path: "work/plan.txt" })).toEqual(
      refused(
        `Unable to show \`work/plan.txt\`: it isn't in version \`${fourth}\`. Run \`nido versions show ${third} work/plan.txt\` to see the last version that has it.`,
      ),
    );
    expect(await run({ action: "show", version: third, path: "work" })).toEqual(
      printed("work/plan.txt"),
    );
    expect(await run({ action: "show", version: first, path: "../other" })).toEqual(
      refused("Unable to show `../other`: that path is outside the Nest."),
    );
  });

  test("compares with the current files, the version before, or another one", async () => {
    const [first = "", second = "", third = ""] = version;
    await write("work/plan.txt", "one\n2\nthree");
    const toCurrent = `Changes since version \`${first}\``;
    expect(await run({ action: "diff", version: first, path: "work/plan.txt" })).toEqual(
      printed(
        toCurrent,
        "",
        "plan.txt → work/plan.txt (Moved)",
        "  one",
        "- two",
        "+ 2",
        "+ three",
        "  (No line break at the end)",
      ),
    );
    expect(await run({ action: "diff", version: first })).toEqual(
      printed(
        `Changes since version \`${first}\``,
        "Only includes files changed in that version.",
        "",
        "plan.txt (Deleted)",
        "- one",
        "- two",
      ),
    );
    expect(await run({ action: "diff", version: second, against: "previous" })).toEqual(
      printed(
        `Changes from version \`${first}\` to version \`${second}\``,
        "",
        "plan.txt",
        "  one",
        "- two",
        "+ 2",
      ),
    );
    expect(await run({ action: "diff", version: third, against: "previous" })).toEqual(
      printed(
        `Changes from version \`${second}\` to version \`${third}\``,
        "",
        "plan.txt → work/plan.txt (Moved)",
      ),
    );
    // The older one comes first, whichever is named first.
    for (const [one, against] of [
      [first, third],
      [third, first],
    ] as const) {
      expect(await run({ action: "diff", version: one, path: "work/plan.txt", against })).toEqual(
        printed(
          `Changes from version \`${first}\` to version \`${third}\``,
          "",
          "plan.txt → work/plan.txt (Moved)",
          "  one",
          "- two",
          "+ 2",
        ),
      );
    }
    expect((await run({ action: "diff", version: first, against: "previous" })).out).toEqual([
      `In version \`${first}\`, the first one`,
      "",
      "b.txt (Added)",
      "+ b",
      "",
      "plan.txt (Added)",
      "+ one",
      "+ two",
    ]);
    expect(await run({ action: "diff", version: first, path: "b.txt" })).toEqual(
      printed(`Changes since version \`${first}\``, "", "No differences."),
    );
    // The item is deleted, and another one has its first path.
    await rm(inNest("work/plan.txt"));
    await write("plan.txt", "another");
    await save(5);
    expect(await run({ action: "diff", version: first, path: "work/plan.txt" })).toEqual(
      printed(toCurrent, "", "plan.txt (Deleted)", "- one", "- two"),
    );
    expect(await run({ action: "diff", version: first, path: "never.txt" })).toEqual(
      refused(`Unable to compare \`never.txt\`: it isn't in version \`${first}\`.`),
    );
  });
});

test("a page is meant by its folder, and follows its ID to a new place", async () => {
  const page = (text: string) => createNidoPageDocument(id, `\n${text}\n`);
  const id = createId();
  await write("trip/page.md", page("One"));
  await write("trip/map.txt", "map");
  await save(1);
  await move("trip", "plans/trip");
  await write("plans/trip/page.md", page("Two"));
  await save(2);
  const [first = "", second = ""] = await ids();
  const shown = await run({ action: "show", version: first, path: "plans/trip" });
  expect(shown.out.at(-1)).toBe("One");
  expect(shown.err).toEqual(["`plans/trip` was at `trip/page.md` in this version."]);
  // Without a hint, because this is where it was.
  expect((await run({ action: "show", version: first, path: "trip" })).err).toEqual([]);
  expect((await run({ action: "diff", version: first, path: "trip" })).out.slice(2)).toEqual([
    "trip/page.md → plans/trip/page.md (Moved)",
    "  … 3 unchanged lines",
    `    id: ${id}`,
    ...["  ---", "", "- One", "+ Two"],
  ]);
  // Another item at the old path isn't this one.
  await write("trip/page.md", "Other");
  expect((await run({ action: "diff", version: first, path: "trip" })).out[2]).toBe(
    "trip/page.md → plans/trip/page.md (Moved)",
  );
  const { out } = await run({ path: "plans/trip" });
  expect(out.slice(-6)).toEqual([
    `|  Saved changes  ${second}`,
    "|  trip → plans/trip",
    "|  2 files moved",
    "`  studio",
    ...OPEN_ONE,
  ]);
});

test("writes the exact bytes, and gives only sizes of what isn't text in a terminal", async () => {
  const photo = new Uint8Array([0xff, 0, 13, 10, 7]);
  await write("photo.jpg", photo);
  await write("crlf.txt", "one\r\ntwo");
  await save(1);
  await write("photo.jpg", new Uint8Array(3 * 1024));
  const [version = ""] = await ids();
  const bytesOf = async (path: string) =>
    (await run({ action: "show", version, path }, { isTerminal: false })).bytes;
  expect(await bytesOf("photo.jpg")).toEqual(Buffer.from(photo));
  expect(await bytesOf("crlf.txt")).toEqual(Buffer.from("one\r\ntwo"));
  expect(await run({ action: "show", version, path: "photo.jpg" })).toEqual(
    refused(
      `Unable to show \`photo.jpg\`: it isn't a text file. Run \`nido versions show ${version} photo.jpg > old-photo.jpg\` to save a copy.`,
    ),
  );
  expect((await run({ action: "diff", version })).out.slice(3)).toEqual([
    "photo.jpg",
    "Changed: 1 KB → 3 KB",
  ]);
  const added = await run({ action: "diff", version, path: "photo.jpg", against: "previous" });
  expect(added.out.slice(2)).toEqual(["photo.jpg (Added)", "1 KB"]);
});

test("names the earlier item at a path, and what only this device has", async () => {
  await useHistory({ enabled: true, deviceOnlyFolders: ["diary"] });
  await write("a.txt", "one");
  await write("diary/day.txt", "secret");
  await save(1);
  await rm(inNest("a.txt"));
  await save(2);
  await write("a.txt", "something new");
  await save(3);
  const { out } = await run({ path: "a.txt" });
  expect(out[1]).toBe("1 version");
  const { out: diary } = await run({ path: "diary/day.txt" });
  expect(diary.at(-3)).toBe("`  studio · Only on this device");
  const last = /^Another item was at `a.txt` before\. Its last version is `([0-9a-f]{8})`\.$/.exec(
    out.at(-3) ?? "",
  )?.[1];
  expect(await run({ action: "show", version: last ?? "", path: "a.txt" })).toEqual(printed("one"));
});

test("says what's wrong with a version's ID", async () => {
  expect(await run({ action: "show", version: "abc" })).toEqual(
    refused("Unable to find version `abc`: enter at least 4 characters of its ID."),
  );
  expect(await run({ action: "diff", version: "plan.md" }, { nest: "personal" })).toEqual(
    refused(
      "Unable to find version `plan.md`. Run `nido versions list --nest personal` to see all versions.",
    ),
  );
});

test("without versions it says how they come, and with history off old ones still open", async () => {
  expect(await run({})).toEqual(
    printed("No versions of `Personal` yet. Run `nido versions status` to see the progress."),
  );
  await write("a.txt", "one");
  await save(1);
  await useHistory({ enabled: false });
  const [version = ""] = await ids();
  expect(await run({ action: "show", version, path: "a.txt" })).toEqual(printed("one"));
  expect(await run({ path: "b.txt" }, { nest: "personal" })).toEqual(
    printed("No versions of `b.txt` yet. Run `nido versions on --nest personal` to start saving."),
  );
});

test("a folder outside the Nests is refused", async () => {
  expect(await run({}, { cwd: root })).toEqual(
    refused(
      "Unable to read versions: this folder isn't in a Nest. Run `nido versions list` again inside your Nest's folder.",
    ),
  );
});

test.skipIf(!canLockFolders)(
  "an account that can't open the versions learns who can, and nothing else",
  async () => {
    await write("a.txt", "one");
    await save(1);
    const [version = ""] = await ids();
    const versions = join(versioningRoot(home), "nests");
    await chmod(versions, 0o000);
    try {
      const line = `Unable to read versions: only the account \`${userInfo().username}\` can open them. To let other accounts read them, run \`nido settings set versionHistory.readableByOtherAccounts true\`.`;
      expect(await run({})).toEqual(refused(line));
      expect(await run({ action: "show", version, path: "a.txt" })).toEqual(refused(line));
      expect(await run({ action: "diff", version })).toEqual(refused(line));
    } finally {
      await chmod(versions, 0o700);
    }
  },
);

test("without a path, compares everything that differs between two versions", async () => {
  await useHistory({ enabled: true, deviceOnlyFolders: ["diary"] });
  await write("a.txt", "a\n");
  await write("b.txt", "b\n");
  await write("diary/day.txt", "one\n");
  await save(1);
  await write("b.txt", "2\n");
  await write("diary/day.txt", "two\n");
  await save(2);
  await write("a.txt", "1\n");
  await save(3);
  await write("a.txt", "a\n");
  await write("b.txt", "b\n");
  await write("diary/day.txt", "one\n");
  await save(4);
  const idOf = async (path: string) => {
    const { out } = await run({ path });
    return out.flatMap((line) => /^\| {2}(?:Added|Changed) \S+ {2}(\w{8})$/.exec(line)?.[1] ?? []);
  };
  const [first = "", third = "", fourth = ""] = await idOf("a.txt");
  // The third version itself only changed `a.txt`.
  expect(await run({ action: "diff", version: third, against: first })).toEqual(
    printed(
      `Changes from version \`${first}\` to version \`${third}\``,
      ...["", "a.txt", "- a", "+ 1"],
      ...["", "b.txt", "- b", "+ 2"],
      ...["", "diary/day.txt", "- one", "+ two"],
    ),
  );
  expect((await run({ action: "diff", version: fourth, against: first })).out.slice(2)).toEqual([
    "No differences.",
  ]);
});

test("a folder means all files in it", async () => {
  await useHistory({ enabled: true, deviceOnlyFolders: ["diary"] });
  await write("trip/a.txt", "a\n");
  await write("trip/gone.txt", "gone\n");
  await write("trip/deep/same.txt", "same\n");
  await write("trip/old.txt", "one\ntwo\nthree\nfour\n");
  await write("tripod.txt", "1\n");
  await write("diary/day.txt", "one\n");
  await save(1);
  await write("tripod.txt", "2\n");
  await move("trip/old.txt", "trip/new.txt");
  await write("trip/a.txt", "b\n");
  await save(2);
  await rm(inNest("trip/gone.txt"));
  await write("trip/added.txt", "added\n");
  await write("diary/day.txt", "two\n");
  const [first = "", second = ""] = (await run({ path: "tripod.txt" })).out.flatMap(
    (line) => /^\| {2}(?:Added|Changed) \S+ {2}(\w{8})$/.exec(line)?.[1] ?? [],
  );

  const show = (path: string) => run({ action: "show", version: first, path });
  const files = ["trip/a.txt", "trip/deep/same.txt", "trip/gone.txt", "trip/old.txt"];
  expect(await show("trip")).toEqual(printed(...files));
  expect(await show("diary")).toEqual(printed("diary/day.txt"));

  const moved = ["", "trip/old.txt → trip/new.txt (Moved)"];
  const changed = ["trip/a.txt", "- a", "+ b"];
  const since = (path: string) => run({ action: "diff", version: first, path });
  expect(await since("trip")).toEqual(
    printed(
      `Changes since version \`${first}\``,
      ...["", ...changed],
      ...["", "trip/added.txt (Added)", "+ added"],
      ...["", "trip/gone.txt (Deleted)", "- gone"],
      ...moved,
    ),
  );
  expect((await since("trip/deep")).out.slice(2)).toEqual(["No differences."]);
  expect((await since("diary")).out.slice(2)).toEqual(["diary/day.txt", "- one", "+ two"]);
  expect(await since("nowhere")).toEqual(
    refused(`Unable to compare \`nowhere\`: it isn't in version \`${first}\`.`),
  );
  for (const against of ["previous", first]) {
    const { out } = await run({ action: "diff", version: second, path: "trip", against });
    expect(out.slice(2)).toEqual([...changed, ...moved]);
  }
});
