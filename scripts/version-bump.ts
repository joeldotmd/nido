import {
  bumpVersion,
  getSynchronizedVersion,
  isVersionBump,
  readVersionedManifests,
  writeVersionedManifests,
} from "./versioning.js";

const bump = process.argv[2];

if (!isVersionBump(bump)) {
  console.error("Usage: bun run version:bump <patch|minor|major>");
  process.exit(1);
}

try {
  const manifests = await readVersionedManifests();
  const currentVersion = getSynchronizedVersion(manifests);
  const nextVersion = bumpVersion(currentVersion, bump);

  await writeVersionedManifests(manifests, nextVersion);

  console.log(`Nido ${currentVersion} → ${nextVersion}`);

  for (const { path } of manifests) {
    console.log(`  updated ${path}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
