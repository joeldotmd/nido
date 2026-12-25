import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export const VERSIONED_APP_PACKAGE_PATHS = [
  "apps/cli/package.json",
  "apps/api/package.json",
  "apps/mcp/package.json",
  "apps/web/package.json",
] as const;

export const VERSION_BUMPS = ["patch", "minor", "major"] as const;

export type VersionBump = (typeof VERSION_BUMPS)[number];

export type PackageManifest = {
  name?: string;
  version?: string;
  [key: string]: unknown;
};

export type VersionedManifest = {
  path: (typeof VERSIONED_APP_PACKAGE_PATHS)[number];
  manifest: PackageManifest;
};

export function isVersionBump(value: string | undefined): value is VersionBump {
  return VERSION_BUMPS.includes(value as VersionBump);
}

export function parseVersion(version: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);

  if (!match) {
    throw new Error(`Expected a plain SemVer version like "0.1.0", got "${version}"`);
  }

  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function bumpVersion(version: string, bump: VersionBump): string {
  let [major, minor, patch] = parseVersion(version);

  switch (bump) {
    case "major":
      major += 1;
      minor = 0;
      patch = 0;
      break;
    case "minor":
      minor += 1;
      patch = 0;
      break;
    case "patch":
      patch += 1;
      break;
  }

  return `${major}.${minor}.${patch}`;
}

export async function readVersionedManifests(): Promise<VersionedManifest[]> {
  return Promise.all(
    VERSIONED_APP_PACKAGE_PATHS.map(async (path) => {
      const contents = await readFile(resolve(path), "utf8");

      return {
        path,
        manifest: JSON.parse(contents) as PackageManifest,
      };
    }),
  );
}

export function getSynchronizedVersion(manifests: VersionedManifest[]): string {
  for (const { path, manifest } of manifests) {
    if (!manifest.version) {
      throw new Error(`Missing version in ${path}`);
    }

    parseVersion(manifest.version);
  }

  const versions = new Set(manifests.map(({ manifest }) => manifest.version));

  if (versions.size !== 1) {
    const details = manifests
      .map(({ path, manifest }) => `  ${path}: ${manifest.version ?? "<missing>"}`)
      .join("\n");

    throw new Error(`Nido app versions are out of sync:\n${details}`);
  }

  const [version] = versions;

  if (!version) {
    throw new Error("Unable to determine current Nido version");
  }

  return version;
}

export async function writeVersionedManifests(
  manifests: VersionedManifest[],
  version: string,
): Promise<void> {
  parseVersion(version);

  await Promise.all(
    manifests.map(async ({ path, manifest }) => {
      manifest.version = version;

      await writeFile(resolve(path), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }),
  );
}
