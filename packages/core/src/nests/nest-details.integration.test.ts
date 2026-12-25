import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleHome } from "../testing/sample-home.js";
import { listNestSummaries, nestDisplayName } from "./nest-details.js";

let dir = "";
let home: SampleHome;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-nest-details-"));
  home = await buildSampleHome(dir, { variant: "full" });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const nestJson = (index: number) => join(home.nests[index]!.path, ".nido", "nest.json");

describe("Nest details", () => {
  test("lists every registered Nest with its name, folder, purpose and icon", async () => {
    const [personal, work] = home.nests;
    expect(await listNestSummaries(home.homePath)).toEqual([
      {
        id: personal!.id,
        slug: "personal",
        displayName: "Personal",
        rootPath: personal!.path,
        icon: null,
        purpose: "personal",
        status: "ok",
      },
      {
        id: work!.id,
        slug: "work",
        displayName: "Work",
        rootPath: work!.path,
        icon: null,
        purpose: "work",
        status: "ok",
      },
    ]);
  });

  test("doesn't read a nest.json that's a symlink, and lists that Nest as invalid", async () => {
    // A valid nest.json elsewhere: followed, its name would show for this Nest.
    const outside = join(dir, "elsewhere.json");
    const metadata = JSON.parse(await readFile(nestJson(1), "utf8"));
    await writeFile(outside, JSON.stringify({ ...metadata, displayName: "Elsewhere" }));
    await rm(nestJson(1));
    await symlink(outside, nestJson(1));

    const [, work] = await listNestSummaries(home.homePath);
    expect(work).toMatchObject({ slug: "work", displayName: "work", status: "invalid" });
  });

  test("reads the icon from nest.json", async () => {
    const metadata = JSON.parse(await readFile(nestJson(1), "utf8"));
    await writeFile(
      nestJson(1),
      JSON.stringify({ ...metadata, icon: { library: "lucide", name: "briefcase" } }),
    );
    const [, work] = await listNestSummaries(home.homePath);
    expect(work?.icon).toEqual({ library: "lucide", name: "briefcase" });
  });

  test("names a Nest with a blank display name by its slug, everywhere", async () => {
    const metadata = JSON.parse(await readFile(nestJson(1), "utf8"));
    await writeFile(nestJson(1), JSON.stringify({ ...metadata, displayName: "  " }));
    const [, work] = await listNestSummaries(home.homePath);
    expect(work?.displayName).toBe("work");
    expect(await nestDisplayName({ rootPath: home.nests[1]!.path, slug: "work" })).toBe("work");
    expect(await nestDisplayName({ rootPath: home.nests[0]!.path })).toBe("Personal");
  });

  test("lists a Nest whose nest.json is broken or missing by its slug", async () => {
    await writeFile(nestJson(0), "{ not json");
    await rm(nestJson(1));
    const summaries = await listNestSummaries(home.homePath);
    expect(
      summaries.map(({ displayName, purpose, status }) => ({ displayName, purpose, status })),
    ).toEqual([
      { displayName: "personal", purpose: null, status: "invalid" },
      { displayName: "work", purpose: null, status: "invalid" },
    ]);
  });
});
