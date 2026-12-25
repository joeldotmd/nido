import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { readRegistry, type Registry } from "./registry";

/** A made-up registry: one agent installed from npm, one from a download only. */
const registryFile = {
  version: "1.0.0",
  agents: [
    {
      id: "sample-acp",
      name: "Sample Agent",
      version: "3.1.0",
      description: "A made-up agent for tests",
      distribution: {
        npx: {
          package: "@sample-scope/sample-agent-acp@3.1.0",
          args: ["--acp"],
          env: { SAMPLE: "1" },
        },
      },
    },
    {
      id: "other-acp",
      name: "Other Agent",
      version: "0.4.0",
      distribution: {
        binary: { "linux-x86_64": { archive: "http://127.0.0.1/other.tar.gz", cmd: "./other" } },
      },
    },
  ],
  extensions: [],
};

const expected: Registry = {
  agents: [
    {
      id: "sample-acp",
      name: "Sample Agent",
      version: "3.1.0",
      npx: {
        package: "@sample-scope/sample-agent-acp@3.1.0",
        args: ["--acp"],
        env: { SAMPLE: "1" },
      },
    },
    { id: "other-acp", name: "Other Agent", version: "0.4.0", npx: null },
  ],
};

let folder: string;
let savedPath: string;
let answer: () => Response | Promise<Response>;
let requests: number;
let server: ReturnType<typeof Bun.serve>;
let url: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-registry-"));
  savedPath = chatsStatePlaces(folder).registry;
  requests = 0;
  answer = () => Response.json(registryFile);
  server = Bun.serve({
    port: 0,
    fetch: () => {
      requests += 1;
      return answer();
    },
  });
  url = `http://127.0.0.1:${server.port}/registry.json`;
});

afterEach(async () => {
  await server.stop(true);
  await rm(folder, { recursive: true, force: true });
});

/** A URL nothing listens on: the server's port once it has stopped. */
async function stoppedUrl(): Promise<string> {
  await server.stop(true);
  return url;
}

test("reads the registry and saves it in the agents folder", async () => {
  expect(await readRegistry({ savedPath, url })).toEqual({
    source: "network",
    registry: expected,
  });
  expect(JSON.parse(await readFile(savedPath, "utf8"))).toEqual(registryFile);
  expect(await readdir(path.dirname(savedPath))).toEqual(["registry.json"]);
});

test("uses the saved copy when the network is down", async () => {
  await readRegistry({ savedPath, url });
  const offline = await stoppedUrl();

  expect(await readRegistry({ savedPath, url: offline })).toEqual({
    source: "saved",
    registry: expected,
    failure: { kind: "unreachable" },
  });
});

test("has no registry when the network is down and nothing was saved", async () => {
  expect(await readRegistry({ savedPath, url: await stoppedUrl() })).toEqual({
    source: "none",
    failure: { kind: "unreachable" },
  });
});

test("counts a broken saved copy as none", async () => {
  await readRegistry({ savedPath, url });
  await writeFile(savedPath, '{"version": "1.0.0", "agents": [');

  expect(await readRegistry({ savedPath, url: await stoppedUrl() })).toEqual({
    source: "none",
    failure: { kind: "unreachable" },
  });
});

test("refuses an answer of the wrong shape and keeps the old copy", async () => {
  await readRegistry({ savedPath, url });
  const saved = await readFile(savedPath, "utf8");

  for (const wrong of [
    () => Response.json({ version: "1.0.0", agents: "none" }),
    () => Response.json([registryFile]),
    () => new Response("<html>Not a registry</html>"),
  ]) {
    answer = wrong;
    expect(await readRegistry({ savedPath, url })).toEqual({
      source: "saved",
      registry: expected,
      failure: { kind: "invalid" },
    });
    expect(await readFile(savedPath, "utf8")).toBe(saved);
  }
});

test("skips an entry of the wrong shape and keeps the others", async () => {
  answer = () =>
    Response.json({
      ...registryFile,
      agents: [{ id: "broken-acp", distribution: { npx: { package: 7 } } }, ...registryFile.agents],
    });

  expect(await readRegistry({ savedPath, url })).toEqual({
    source: "network",
    registry: expected,
  });
});

test("refuses an error status and keeps the old copy", async () => {
  await readRegistry({ savedPath, url });
  answer = () => new Response("Unavailable", { status: 503 });

  expect(await readRegistry({ savedPath, url })).toEqual({
    source: "saved",
    registry: expected,
    failure: { kind: "status", status: 503 },
  });
});

test("refuses an answer over the size limit, with or without its length", async () => {
  const large = JSON.stringify({ ...registryFile, extensions: ["x".repeat(4096)] });
  const chunked = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(large));
          controller.close();
        },
      }),
    );

  for (const tooLarge of [() => new Response(large), chunked]) {
    answer = tooLarge;
    expect(await readRegistry({ savedPath, url, maxBytes: 1024 })).toEqual({
      source: "none",
      failure: { kind: "too-large" },
    });
  }
  expect(await readdir(folder)).toEqual([]);
});

test("gives up on an answer that takes too long", async () => {
  answer = () =>
    new Promise((resolve) => setTimeout(() => resolve(Response.json(registryFile)), 2000));

  expect(await readRegistry({ savedPath, url, timeoutMs: 100 })).toEqual({
    source: "none",
    failure: { kind: "timeout" },
  });
  expect(requests).toBe(1);
});
