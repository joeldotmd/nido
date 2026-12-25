import { readFile } from "node:fs/promises";
import { createPage } from "@nido/core";
import { compactId, titleSlug } from "@nido/core/addresses";
import { largePageBody } from "@nido/core/testing";
import { largeTableBody } from "../measure/large-page-sample.js";
import { measureSaves, processClock } from "../measure/page-saves.js";
import { expect, test } from "../support/fixtures.js";

// The large-Page measure (`bun run measure:page-typing`) at a small size, so the checks run it.
test("the typing and saving measure runs on a small Page and counts each save", async ({
  page,
  nido,
}) => {
  const name = "measure-typing";
  const { id } = await createPage(nido.personal.path, `inbox/${name}`, {
    body: largePageBody(60),
  });
  const runs = await measureSaves(page, {
    url: `${nido.nestPath}/p/${titleSlug(name)}-${compactId(id)}`,
    nestPath: nido.personal.path,
    api: processClock(nido.apiPid()),
    monitor: null,
    saves: 2,
    keys: "typed ",
  });
  expect(runs).toHaveLength(2);
  for (const run of runs) {
    expect(run.keystrokes).toHaveLength("typed ".length);
    for (const time of run.keystrokes) expect(time).toBeGreaterThan(0);
    expect(run.saves).toBe(1);
    expect(run.saveMs).toBeGreaterThan(0);
    expect(run.requests).toBeGreaterThanOrEqual(1);
    expect(run.requestBytes).toBeGreaterThan(0);
    // Read from the system's process table, which only Linux has here. Counted in clock ticks,
    // so a short save may show none.
    if (process.platform === "linux") expect(run.apiBusyMs).toBeGreaterThanOrEqual(0);
    else expect(run.apiBusyMs).toBeNull();
    expect(run.monitorBusyMs).toBeNull();
  }
  const file = await readFile(nido.at("inbox", name, "page.md"), "utf8");
  expect(file).toContain("typed typed Paragraph 1 with");
});

// The measure's table (`--table-rows`) at a small size: keys typed in a cell of its middle row.
test("the typing measure runs in a table's cell and counts each save", async ({ page, nido }) => {
  const name = "measure-table";
  const { id } = await createPage(nido.personal.path, `inbox/${name}`, {
    body: largeTableBody(20),
  });
  const runs = await measureSaves(page, {
    url: `${nido.nestPath}/p/${titleSlug(name)}-${compactId(id)}`,
    nestPath: nido.personal.path,
    api: null,
    monitor: null,
    saves: 2,
    keys: "typed ",
    place: "cell",
  });
  expect(runs).toHaveLength(2);
  for (const run of runs) {
    expect(run.keystrokes).toHaveLength("typed ".length);
    expect(run.saves).toBe(1);
  }
  // The header row and 20 rows: the middle one is row 10.
  const file = await readFile(nido.at("inbox", name, "page.md"), "utf8");
  expect(file).toMatch(/\| typed typed Item 10 +\|/);
});
