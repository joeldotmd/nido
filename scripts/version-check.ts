import { getSynchronizedVersion, readVersionedManifests } from "./versioning.js";

try {
  const manifests = await readVersionedManifests();
  const version = getSynchronizedVersion(manifests);

  console.log(`Nido app versions are in sync: ${version}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
