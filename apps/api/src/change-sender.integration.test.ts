import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPairing, readProgramKey } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createApiApp } from "./app.js";

const HOST = "127.0.0.1:6436";
const ORIGIN = `http://${HOST}`;
const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";

let dir = "";
let accessFolder = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-change-sender-"));
  accessFolder = join(dir, "access");
  const home = await buildSampleHome(join(dir, "home"), { variant: "demo" });
  nest = home.nests[0]!;
  await mkdir(join(nest.path, "inbox/target"), { recursive: true });
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "target/b.txt"]) {
    await writeFile(join(nest.path, "inbox", name), name);
  }
  app = await createApiApp({ homePath: home.homePath, accessFolder });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function signedInHeaders(): Promise<{ headers: Record<string, string>; session: string }> {
  const { link } = await createPairing(accessFolder);
  const answer = await app.inject({
    method: "POST",
    url: "/v1/sign-in",
    payload: { link },
    headers: { host: HOST, origin: ORIGIN, "user-agent": SAFARI },
  });
  const cookie = String(answer.headers["set-cookie"]).split(";")[0]!;
  const state = JSON.parse(await readFile(join(accessFolder, "access.json"), "utf8"));
  return { headers: { host: HOST, origin: ORIGIN, cookie }, session: state.sessions[0].id };
}

type SavedRecord = {
  id: string;
  principal: string;
  authority: string;
  sender: unknown;
  endedSender?: unknown;
};

async function records(kind: string): Promise<SavedRecord[]> {
  const folder = join(nest.path, ".nido/audit", kind);
  const names = await readdir(folder).catch(() => []);
  return Promise.all(
    names.map(async (name) => JSON.parse(await readFile(join(folder, name), "utf8"))),
  );
}

test("audit records include the browser name and sign-in ID but omit the cookie", async () => {
  const { headers, session } = await signedInHeaders();
  const ask = async (method: "GET" | "POST" | "DELETE", path: string, payload?: object) => {
    const answer = await app.inject({
      method,
      url: `/v1/nests/${nest.id}${path}`,
      headers,
      ...(payload && { payload }),
    });
    expect(`${path} ${answer.statusCode} ${answer.statusCode < 300 ? "" : answer.body}`).toMatch(
      / 20\d $/,
    );
    return answer.json();
  };
  const trash = async (path: string) => (await ask("POST", "/trash", { path })).entry.id as string;

  await ask("POST", `/trash/${await trash("inbox/a.txt")}/restore`, {});
  await ask("DELETE", `/trash/${await trash("inbox/a.txt")}`, { confirmed: true });
  const last = await trash("inbox/c.txt");
  await ask("DELETE", "/trash", { confirmed: true, entryIds: [last] });
  await ask("POST", "/items/delete", { path: "inbox/d.txt", confirmed: true });
  const page = await ask("POST", "/items/create", { kind: "page", folder: "inbox" });
  await ask("POST", "/items/title", { path: page.path, title: "Trip plan" });

  // The editor uses a separate route to restore a page from the trash.
  const { path } = await ask("POST", "/items/create", { kind: "page", folder: "inbox" });
  const { id } = await ask("POST", "/items/identify", { path });
  const document = await ask("GET", `/items/document?path=${encodeURIComponent(path)}`);
  await trash(path);
  const restored = await ask("POST", "/items/document/restore", {
    path,
    id,
    startText: document.text,
    startBom: document.bom,
    edits: [],
  });
  expect(restored.status).toBe("restored");

  const move = await ask("POST", "/moves", {
    from: "inbox/b.txt",
    to: "inbox/target/b.txt",
    ifTaken: "replace",
  });
  const until = async (state: string) => {
    for (let tries = 0; tries < 500; tries += 1) {
      const answer = await ask("GET", `/moves/${move.id}`);
      if (answer.state === state) return;
      await Bun.sleep(20);
    }
    throw new Error(`The move never became ${state}`);
  };
  await until("ready");
  await ask("POST", `/moves/${move.id}/run`, { confirmed: true });
  await until("complete");

  await writeFile(join(nest.path, "inbox/from.md"), "One\n\nTwo\n");
  await writeFile(join(nest.path, "inbox/to.md"), "Three\n");
  const { revision } = await ask("GET", "/items/document?path=inbox/from.md");
  const moved = await ask("POST", "/items/document/move-blocks", {
    path: "inbox/from.md",
    revision,
    blocks: { parent: null, from: 1, to: 2 },
    target: "inbox/to.md",
  });
  expect(moved.status).toBe("moved");

  const form = new FormData();
  form.append("plan", JSON.stringify({ folder: "inbox", choices: { "e.txt": "replace" } }));
  form.append("path", "e.txt");
  form.append("file", new Blob(["new"]), "e.txt");
  const encoded = new Response(form);
  const contentType = encoded.headers.get("content-type")!;
  const upload = await app.inject({
    method: "POST",
    url: `/v1/nests/${nest.id}/uploads`,
    headers: { ...headers, "content-type": contentType },
    payload: Buffer.from(await encoded.arrayBuffer()),
  });
  expect(upload.statusCode).toBe(200);

  const sender = { kind: "browser", session, browser: "Safari on iPhone" };
  const expected = {
    trash: 6,
    restores: 2,
    deletes: 1,
    retitles: 1,
    transfers: 2,
    uploads: 1,
    "block-moves": 1,
  };
  for (const [kind, count] of Object.entries(expected)) {
    const found = await records(kind);
    expect(`${kind} ${found.length}`).toBe(`${kind} ${count}`);
    for (const record of found) {
      expect(record).toMatchObject({ principal: "local-owner", authority: "local-api", sender });
    }
  }
  const ended = (await records("trash")).filter(({ endedSender }) => endedSender !== null);
  expect(ended.map(({ endedSender }) => endedSender)).toEqual([sender, sender, sender, sender]);
  const text = JSON.stringify(await Promise.all(Object.keys(expected).map(records)));
  expect(text).not.toContain(headers.cookie!.split("=")[1]!);
});

test("the trash record marks program access without saving the API key", async () => {
  const authorization = `Bearer ${await readProgramKey(accessFolder)}`;
  const answer = await app.inject({
    method: "POST",
    url: `/v1/nests/${nest.id}/trash`,
    headers: { host: HOST, authorization },
    payload: { path: "inbox/a.txt" },
  });
  expect(answer.statusCode).toBe(200);
  const [record] = await records("trash");
  expect(record).toMatchObject({ sender: { kind: "nido-program" }, endedSender: null });
  expect(JSON.stringify(record)).not.toContain(authorization.slice(7));
});

test("each undo and redo step records the requesting browser", async () => {
  const send = async (headers: Record<string, string>, path: string, payload?: object) => {
    const answer = await app.inject({
      method: payload ? "POST" : "GET",
      url: `/v1/nests/${nest.id}${path}`,
      headers,
      ...(payload && { payload }),
    });
    expect(answer.statusCode).toBeLessThan(300);
    return answer.json();
  };
  const program = {
    host: HOST,
    authorization: `Bearer ${await readProgramKey(accessFolder)}`,
  };
  const { headers, session } = await signedInHeaders();
  const undo = async (changeId: string): Promise<string> => {
    const { id } = await send(headers, "/undos", { changeId });
    for (let tries = 0; tries < 500; tries += 1) {
      const answer = await send(headers, `/undos/${id}`);
      if (answer.state === "complete") return id;
      if (answer.state !== "running") throw new Error(`The undo ended as ${answer.state}`);
      await Bun.sleep(20);
    }
    throw new Error("The undo never finished");
  };
  const page = await send(program, "/items/create", { kind: "page", folder: "inbox" });
  const titled = await send(program, "/items/title", { path: page.path, title: "Trip plan" });
  const { entry } = await send(program, "/trash", { path: "inbox/a.txt" });
  await writeFile(join(nest.path, "inbox/from.md"), "One\n\nTwo\n");
  await writeFile(join(nest.path, "inbox/to.md"), "Three\n");
  const { revision } = await send(program, "/items/document?path=inbox/from.md");
  const moved = await send(program, "/items/document/move-blocks", {
    path: "inbox/from.md",
    revision,
    blocks: { parent: null, from: 1, to: 2 },
    target: "inbox/to.md",
  });
  const kinds = ["transfers", "retitles", "restores", "trash", "undos", "block-moves"];
  const before = new Set((await Promise.all(kinds.map(records))).flat().map(({ id }) => id));

  // The page rename covers moves and title changes. The file covers restore and trash.
  await undo(await undo(titled.changeId));
  await undo(await undo(entry.id));
  await undo(await undo(moved.changeId));

  const sender = { kind: "browser", session, browser: "Safari on iPhone" };
  const expected = {
    transfers: 2,
    retitles: 2,
    restores: 1,
    trash: 1,
    undos: 6,
    "block-moves": 2,
  };
  for (const [kind, count] of Object.entries(expected)) {
    const added = (await records(kind)).filter(({ id }) => !before.has(id));
    expect(`${kind} ${added.length}`).toBe(`${kind} ${count}`);
    for (const record of added) expect(record).toMatchObject({ authority: "local-api", sender });
  }
  const trashed = (await records("trash")).find(({ id }) => id === entry.id);
  expect(trashed).toMatchObject({ sender: { kind: "nido-program" }, endedSender: sender });
});
