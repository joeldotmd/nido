/**
 * `bun run shots:compare <before> <after>` compares screenshots byte for byte. List added, missing
 * and changed pictures and show changed pairs side by side in `<after>/compare.html`. Exit with 1
 * for any difference.
 */
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";

export type ShotComparison = {
  same: string[];
  changed: string[];
  missing: string[];
  added: string[];
};

async function listPictures(folder: string): Promise<Set<string>> {
  const entries = await readdir(folder, { withFileTypes: true });
  return new Set(
    entries.filter((entry) => entry.isFile() && entry.name.endsWith(".png")).map((e) => e.name),
  );
}

async function sameBytes(first: string, second: string): Promise<boolean> {
  const [a, b] = await Promise.all([Bun.file(first).bytes(), Bun.file(second).bytes()]);
  return Buffer.compare(a, b) === 0;
}

export async function compareShotFolders(before: string, after: string): Promise<ShotComparison> {
  const [beforeNames, afterNames] = await Promise.all([listPictures(before), listPictures(after)]);
  const comparison: ShotComparison = { same: [], changed: [], missing: [], added: [] };
  for (const name of [...beforeNames].sort()) {
    if (!afterNames.has(name)) comparison.missing.push(name);
    else if (await sameBytes(path.join(before, name), path.join(after, name))) {
      comparison.same.push(name);
    } else comparison.changed.push(name);
  }
  comparison.added = [...afterNames].filter((name) => !beforeNames.has(name)).sort();
  return comparison;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** A page with each changed pair side by side. Image paths are relative to the page. */
export function comparePage(
  comparison: ShotComparison,
  pageFolder: string,
  before: string,
  after: string,
): string {
  const source = (folder: string, name: string) =>
    escapeHtml(path.relative(pageFolder, path.join(folder, name)).split(path.sep).join("/"));
  const list = (title: string, names: string[]) =>
    names.length === 0
      ? ""
      : `<h2>${title} (${names.length})</h2><ul>${names.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`;
  const pairs = comparison.changed
    .map(
      (name) => `<section><h3>${escapeHtml(name)}</h3><div class="pair">
<figure><img src="${source(before, name)}" alt=""><figcaption>Before</figcaption></figure>
<figure><img src="${source(after, name)}" alt=""><figcaption>After</figcaption></figure>
</div></section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Changed pictures</title>
<style>
body { font-family: system-ui, sans-serif; margin: 24px; color: #1a1a1a; background: #fff; }
.pair { display: flex; gap: 16px; align-items: flex-start; }
figure { margin: 0; flex: 1; min-width: 0; }
img { max-width: 100%; border: 1px solid #ccc; }
</style></head><body>
<h1>Changed pictures</h1>
<p>${comparison.changed.length} changed, ${comparison.missing.length} missing, ${comparison.added.length} new, ${comparison.same.length} the same.</p>
${pairs}
${list("Missing from the second run", comparison.missing)}
${list("New in the second run", comparison.added)}
</body></html>
`;
}

async function main(before: string | undefined, after: string | undefined): Promise<number> {
  if (!before || !after) {
    console.error("Usage: bun run shots:compare <before> <after>");
    return 2;
  }
  const comparison = await compareShotFolders(before, after);
  const compared = comparison.same.length + comparison.changed.length;
  const sections: [string, string[]][] = [
    ["Changed", comparison.changed],
    ["Missing from the second run", comparison.missing],
    ["New in the second run", comparison.added],
  ];
  for (const [title, names] of sections) {
    if (names.length > 0) console.log([`${title} (${names.length}):`, ...names].join("\n  "));
  }

  const differs = comparison.changed.length + comparison.missing.length + comparison.added.length;
  if (differs === 0) {
    console.log(`No picture differs: ${compared} compared.`);
    return 0;
  }
  const page = path.join(after, "compare.html");
  await writeFile(page, comparePage(comparison, after, before, after));
  console.log(
    `\n${comparison.changed.length} of ${compared} compared pictures differ. See ${page}`,
  );
  return 1;
}

if (import.meta.main) process.exit(await main(process.argv[2], process.argv[3]));
