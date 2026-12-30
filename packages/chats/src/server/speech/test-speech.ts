import path from "node:path";
// Local test servers provide eight fake runtime packages and two small speech models.
import { createHash } from "node:crypto";
import {
  packPackage,
  startFakeServers,
  type FakePackage,
  type FakeServers,
} from "../agents/test-registries";
import type { SpeechCatalog, SpeechFile } from "./catalog";
import { speechRuntime, type SpeechRuntimePins } from "./speech-pins";

export const testModel = "sample-model";
export const otherModel = "other-model";
export const testPlatform = "sherpa-onnx-linux-x64";

export type FakeSpeech = {
  servers: FakeServers;
  models: SpeechCatalog;
  detector: SpeechFile;
  runtime: SpeechRuntimePins;
  /** Tests can change the bytes served at each path to simulate corruption. */
  contents: Map<string, Uint8Array>;
  /** Records each Range header, or null if the request omitted it. */
  ranges: (string | null)[];
  /** Requested files, in order. */
  paths: string[];
  /** Number of downloads to interrupt halfway through. */
  drops: number;
  /** Downloads wait for this promise to resolve. */
  gate: Promise<void>;
  /** Wait before serving each file so tests can observe download progress. */
  delayMs: number;
  /** Overrides the HTTP status for file requests. */
  status: number | null;
  stop(): Promise<void>;
};

export const standInSpeechProgram = [path.join(import.meta.dir, "stand-in-process.ts")];

/** Match the real package layout by listing platform packages as optional dependencies. */
export function fakeRuntimePackages(): Promise<FakePackage[]> {
  const names = Object.keys(speechRuntime.integrity);
  const { version, main } = speechRuntime;
  const optional = names.filter((name) => name !== main);
  return Promise.all(
    names.map((name) =>
      packPackage(
        name === main
          ? {
              name,
              version,
              optionalDependencies: Object.fromEntries(optional.map((each) => [each, version])),
            }
          : { name, version },
        { "index.js": "" },
      ),
    ),
  );
}

export function startFakeSpeech(packages: readonly FakePackage[]): FakeSpeech {
  const servers = startFakeServers(packages, {});
  const contents = new Map<string, Uint8Array>();
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const range = request.headers.get("range");
      fake.ranges.push(range);
      fake.paths.push(new URL(request.url).pathname.slice(1));
      await fake.gate;
      if (fake.delayMs > 0) await Bun.sleep(fake.delayMs);
      if (fake.status !== null) return new Response(null, { status: fake.status });
      const bytes = contents.get(new URL(request.url).pathname.slice(1));
      if (!bytes) return new Response(null, { status: 404 });
      const rest = bytes.slice(range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0);
      if (fake.drops > 0) {
        fake.drops -= 1;
        // Omit Content-Length so the client detects the interruption from the file size alone.
        const half = rest.slice(0, Math.ceil(rest.length / 2));
        return new Response(new Blob([half]).stream(), { status: range ? 206 : 200 });
      }
      return new Response(rest, { status: range ? 206 : 200 });
    },
  });
  const file = (folder: string, name: string): SpeechFile => {
    const bytes = new TextEncoder().encode(`${folder} ${name} `.repeat(200));
    contents.set(`${folder}/${name}`, bytes);
    return {
      name,
      url: `http://127.0.0.1:${server.port}/${folder}/${name}`,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  };
  const model = (id: string): SpeechCatalog[string] => ({
    name: id,
    shortName: id,
    maker: "Sample",
    license: "MIT",
    credit: null,
    memoryBytes: 1,
    heldBytes: 1,
    languages: ["English"],
    load: {
      kind: "transducer",
      modelType: "sample",
      encoder: "encoder.onnx",
      decoder: "encoder.onnx",
      joiner: "encoder.onnx",
      tokens: "tokens.txt",
    },
    sentenceSeconds: {},
    accuracy: null,
    files: [file(id, "encoder.onnx"), file(id, "tokens.txt")],
  });
  const fake: FakeSpeech = {
    servers,
    models: { [testModel]: model(testModel), [otherModel]: model(otherModel) },
    detector: file("detector", "detector.onnx"),
    runtime: {
      ...speechRuntime,
      integrity: Object.fromEntries(packages.map(({ name, integrity }) => [name, integrity])),
      bytes: 10_000,
    },
    contents,
    ranges: [],
    paths: [],
    drops: 0,
    gate: Promise.resolve(),
    delayMs: 0,
    status: null,
    stop: async () => {
      await Promise.all([server.stop(true), servers.stop()]);
    },
  };
  return fake;
}
