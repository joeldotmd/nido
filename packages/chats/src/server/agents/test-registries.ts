// Install tests use a local server on a free port for both the ACP Registry and npm, with test
// packages and no external network calls. Bundle the repository's fake agent into one file so the
// adapter runs without the repository's `node_modules`.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** A package as the fake npm serves it. */
export type FakePackage = {
  name: string;
  version: string;
  manifest: Record<string, unknown>;
  bytes: Uint8Array;
  integrity: string;
};

/** Packs a folder holding `manifest` and `files` with `bun pm pack`. */
export async function packPackage(
  manifest: { name: string; version: string } & Record<string, unknown>,
  files: Record<string, string>,
): Promise<FakePackage> {
  const work = await mkdtemp(path.join(tmpdir(), "nido-fake-package-"));
  try {
    const source = path.join(work, "source");
    await mkdir(source);
    await writeFile(path.join(source, "package.json"), JSON.stringify(manifest));
    for (const [file, text] of Object.entries(files)) {
      await writeFile(path.join(source, file), text);
    }
    const packed = path.join(work, "packed");
    const run = Bun.spawn([process.execPath, "pm", "pack", "--destination", packed, "--quiet"], {
      cwd: source,
      stdout: "ignore",
      stderr: "pipe",
    });
    if ((await run.exited) !== 0) throw new Error(await new Response(run.stderr).text());
    const [tarball] = await readdir(packed);
    if (tarball === undefined) throw new Error(`bun pm pack made no file for ${manifest.name}.`);
    const bytes = new Uint8Array(await readFile(path.join(packed, tarball)));
    const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
    return { name: manifest.name, version: manifest.version, manifest, bytes, integrity };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

let fakeAgentBundle: Promise<string> | null = null;

/** The fake agent's program as one file. */
export function bundledFakeAgent(): Promise<string> {
  fakeAgentBundle ??= (async () => {
    const built = await Bun.build({
      entrypoints: [path.join(import.meta.dir, "../../testing/fake-agent/main.ts")],
      target: "bun",
    });
    const [output] = built.outputs;
    if (!built.success || output === undefined) throw new Error("Unable to bundle the fake agent.");
    return output.text();
  })();
  return fakeAgentBundle;
}

/**
 * A fake adapter package whose program is `program`, with an optional package for its agent and an
 * install script that leaves a `postinstall-ran` file when it runs.
 */
export function fakeAdapterPackage(
  name: string,
  version: string,
  program: string,
  optionalPackage: string,
): Promise<FakePackage> {
  return packPackage(
    {
      name,
      version,
      bin: { [name.split("/").at(-1) ?? name]: "main.js" },
      optionalDependencies: { [optionalPackage]: "1.0.0" },
      scripts: { postinstall: `bun -e "require('fs').writeFileSync('postinstall-ran', '')"` },
    },
    { "main.js": program },
  );
}

export type FakeServers = {
  /** The ACP Registry's address. */
  registryUrl: string;
  /** The npm registry's address, for `BUN_CONFIG_REGISTRY`. */
  npmUrl: string;
  /** Every path asked for, in order. */
  requests: string[];
  /** What the registry answers. */
  registry: unknown;
  /** Packages whose tarball is sent with one byte changed. */
  tampered: Set<string>;
  /** Waits before sending a tarball. */
  tarballDelayMs: number;
  stop(): Promise<void>;
};

/** Starts the fake ACP Registry and npm on a free port. */
export function startFakeServers(packages: readonly FakePackage[], registry: unknown): FakeServers {
  const servers: FakeServers = {
    registryUrl: "",
    npmUrl: "",
    requests: [],
    registry,
    tampered: new Set(),
    tarballDelayMs: 0,
    stop: async () => {
      await server.stop(true);
    },
  };
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const address = new URL(request.url);
      servers.requests.push(decodeURIComponent(address.pathname));
      if (address.pathname === "/registry.json") return Response.json(servers.registry);
      const wanted = decodeURIComponent(address.pathname).slice(1);
      const versions = packages.filter(({ name }) => name === wanted);
      if (versions.length > 0) return Response.json(packument(versions, servers.npmUrl));
      for (const fake of packages) {
        if (wanted === tarballPath(fake)) {
          await Bun.sleep(servers.tarballDelayMs);
          const bytes = new Uint8Array(fake.bytes);
          const at = bytes.length - 10;
          if (servers.tampered.has(fake.name)) bytes[at] = (bytes[at] ?? 0) ^ 1;
          return new Response(bytes);
        }
      }
      return new Response("Not found", { status: 404 });
    },
  });
  servers.registryUrl = `http://127.0.0.1:${server.port}/registry.json`;
  servers.npmUrl = `http://127.0.0.1:${server.port}/`;
  return servers;
}

/** The path a package's tarball is served at. */
export function tarballPath(fake: FakePackage): string {
  return `tarballs/${fake.name}-${fake.version}.tgz`;
}

/** npm's answer for one package name, listing each of its `versions`. */
function packument(versions: readonly FakePackage[], npmUrl: string) {
  return {
    name: versions[0]?.name,
    "dist-tags": { latest: versions.at(-1)?.version },
    versions: Object.fromEntries(
      versions.map((fake) => [
        fake.version,
        {
          ...fake.manifest,
          dist: { tarball: `${npmUrl}${tarballPath(fake)}`, integrity: fake.integrity },
        },
      ]),
    ),
  };
}
