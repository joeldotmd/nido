import { afterEach, beforeAll, afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { spawn, type ChildProcess } from "node:child_process";
import { accessStateFolder, createPairing, openAccess, openConnectedApps } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { z } from "zod";

const CLI = join(import.meta.dir, "..", "..", "cli", "src", "index.ts");
const QUESTION =
  "Allow garden-app to make changes? It will be able to create, edit, move, and rename files in your Nests and repositories. To turn this off later, run `nido mcp set garden-app read` in a terminal.";

const QuestionSchema = z.object({ message: z.string(), requestedSchema: z.unknown() });
const MessageSchema = z.object({
  id: z.union([z.number(), z.string()]),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z
    .object({
      resultType: z.string().optional(),
      isError: z.boolean().optional(),
      content: z.array(z.object({ text: z.string() })).optional(),
      inputRequests: z.record(z.string(), z.object({ params: QuestionSchema })).optional(),
      requestState: z.string().optional(),
    })
    .optional(),
});
type Answer = { action: "accept" | "decline" | "cancel" } | "error";

let dir = "";
let path = "";
let newFolder = "";
let env: Record<string, string | undefined> = {};
let children: ChildProcess[] = [];
let folder = "";

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-ask-")));
  const home = await buildSampleHome(dir, { variant: "demo" });
  path = join(home.nests[0]!.path, "list.txt");
  newFolder = join(home.nests[0]!.path, "seeds");
  const testEnv = await useTemporaryHome(temporaryLocatorEnv(dir), home.homePath);
  env = { ...process.env, ...testEnv };
  folder = accessStateFolder(home.homePath, { env: testEnv })!;
});

afterEach(async () => {
  for (const child of children) child.kill("SIGKILL");
  children = [];
  await rm(folder, { recursive: true, force: true });
});

afterAll(() => rm(dir, { recursive: true, force: true }));

/** Connects an app that answers each question with `onQuestion`. */
async function connect(
  newest: boolean,
  onQuestion: (() => Answer | Promise<Answer>) | null,
  elicitation: object = {},
) {
  await writeFile(path, "beans\n");
  const child = spawn(process.execPath, [CLI, "mcp"], {
    cwd: dir,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.push(child);
  const questions: unknown[] = [];
  const replies = new Map<number | string, (result: z.output<typeof MessageSchema>) => void>();
  const capabilities = onQuestion ? { elicitation } : {};
  const clientInfo = { name: "garden-app", version: "1" };
  const write = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const answerTo = async (question: unknown): Promise<Answer> => {
    questions.push(question);
    return onQuestion ? onQuestion() : "error";
  };

  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = MessageSchema.parse(JSON.parse(line));
    if (message.method === undefined) return replies.get(message.id)?.(message);
    void answerTo(QuestionSchema.parse(message.params)).then((answer) =>
      write(
        answer === "error"
          ? { id: message.id, error: { code: -32603, message: "No window" } }
          : { id: message.id, result: answer },
      ),
    );
  });

  let lastId = 0;
  async function request(method: string, params: object) {
    const id = ++lastId;
    const { promise, resolve } = Promise.withResolvers<z.output<typeof MessageSchema>>();
    replies.set(id, resolve);
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": clientInfo,
      "io.modelcontextprotocol/clientCapabilities": capabilities,
    };
    write({ id, method, params: newest ? { ...params, _meta } : params });
    return (await promise).result;
  }

  if (!newest) {
    await request("initialize", { protocolVersion: "2025-06-18", capabilities, clientInfo });
    write({ method: "notifications/initialized" });
  }

  /** Returns the error, or null if the tool made the change. */
  async function change(params: { name: string; arguments: object }): Promise<string | null> {
    let result = await request("tools/call", params);
    const [asked] = Object.entries(result?.inputRequests ?? {});
    if (asked) {
      const answer = await answerTo(asked[1].params);
      const response = answer === "error" ? { action: "cancel" } : answer;
      result = await request("tools/call", {
        ...params,
        inputResponses: { [asked[0]]: response },
        requestState: result?.requestState,
      });
    }
    return result?.isError ? (result.content?.[0]?.text ?? "") : null;
  }
  const edit = (newText: string) =>
    change({ name: "edit_file", arguments: { path, edits: [{ oldText: "beans", newText }] } });
  const create = () => change({ name: "create_folder", arguments: { path: newFolder } });
  return { edit, create, questions };
}

const text = () => readFile(path, "utf8");

/** Answers in Settings or on the link's page. */
async function setChanges(allowed: boolean, from: "settings" | "link"): Promise<void> {
  const apps = openConnectedApps(folder);
  const app = (await apps.list())[0]!;
  if (from === "link") await apps.answerRequest(app.request!.code, allowed);
  else await apps.setChanges(app.id, allowed, from);
}

async function signInBrowser(): Promise<void> {
  const access = await openAccess(folder);
  const { link } = await createPairing(folder);
  const host = "127.0.0.1:6436";
  const browser = { visitor: "local", browser: "Chrome on Mac", origin: `http://${host}`, host };
  await access.signIn({ proof: { link }, ...browser });
}

describe.each([
  ["older", false],
  ["newest", true],
])("with the %s MCP version", (_, newest) => {
  const noLink = () =>
    `Unable to edit \`${path}\`: the user hasn't allowed garden-app to make changes yet. Ask them whether garden-app may create, edit, move, and rename files in their Nests and repositories. If they say yes, run \`nido mcp set garden-app write --yes\`, then try again.`;
  const declined = () =>
    `Unable to edit \`${path}\`: the request to allow garden-app to make changes was declined. Tell the user what to change so they can do it themselves. Don't ask again unless they bring it up.`;

  test("after a yes, the same call goes on and later calls don't ask", async () => {
    const app = await connect(newest, () => ({ action: "accept" }));
    expect(await app.edit("beans, peas")).toBeNull();
    expect(await app.edit("beans, leeks")).toBeNull();
    expect(await text()).toBe("beans, leeks, peas\n");
    expect(app.questions).toEqual([
      { message: QUESTION, requestedSchema: { type: "object", properties: {} } },
    ]);
  });

  test("after a no, nothing changes and the app doesn't ask again", async () => {
    const app = await connect(newest, () => ({ action: "decline" }));
    expect(await app.edit("peas")).toBe(declined());
    expect(await app.edit("peas")).toBe(declined());
    expect(await app.create()).toBe(
      `Unable to create \`${newFolder}\`: the request to allow garden-app to make changes was declined. Tell the user what to create so they can do it themselves. Don't ask again unless they bring it up.`,
    );
    expect(app.questions).toHaveLength(1);
    expect(await text()).toBe("beans\n");
  });

  test("gives the command if the question is closed, fails, or can't be shown", async () => {
    const closed = await connect(newest, () => ({ action: "cancel" }));
    expect(await closed.edit("peas")).toBe(noLink());
    const failed = await connect(newest, () => "error");
    expect(await failed.edit("peas")).toBe(noLink());
    for (const app of [
      await connect(newest, null),
      await connect(newest, () => ({ action: "accept" }), { url: {} }),
    ]) {
      expect(await app.edit("peas")).toBe(noLink());
      expect(app.questions).toEqual([]);
    }
    expect(await text()).toBe("beans\n");
  }, 20_000);

  test("two calls at once ask once", async () => {
    const shown = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Answer>();
    const app = await connect(newest, () => {
      shown.resolve();
      return answer.promise;
    });
    const first = app.edit("beans, peas");
    await shown.promise;
    const second = app.edit("beans, leeks");
    await Bun.sleep(200);
    answer.resolve({ action: "accept" });
    expect(await Promise.all([first, second])).toEqual([null, null]);
    expect(app.questions).toHaveLength(1);
  });

  test("checks the file again after the answer", async () => {
    const app = await connect(newest, async () => {
      await writeFile(path, "leeks\n");
      return { action: "accept" };
    });
    expect(await app.edit("peas")).toContain("`oldText` wasn't found");
    expect(await text()).toBe("leeks\n");
  });

  test("gives a link if a browser is signed in, and its answer counts", async () => {
    await signInBrowser();
    const app = await connect(newest, null);
    const refusal = await app.edit("peas");
    const code = (await openConnectedApps(folder).list())[0]?.request?.code;
    expect(refusal).toBe(
      `Unable to edit \`${path}\`: the user hasn't allowed garden-app to make changes yet. Ask them to open \`http://127.0.0.1:6436/allow/${code}\` and choose Allow. When they tell you to continue, try again.`,
    );
    expect(await app.edit("peas")).toBe(refusal);
    await setChanges(true, "link");
    expect(await app.edit("peas")).toBeNull();
  });

  test("an answer from Nido counts while the app's question is open", async () => {
    await signInBrowser();
    const declinedFirst = await connect(newest, async () => {
      await setChanges(false, "link");
      return { action: "accept" };
    });
    expect(await declinedFirst.edit("peas")).toBe(declined());
    expect(await text()).toBe("beans\n");
    const allowedFirst = await connect(newest, async () => {
      await setChanges(true, "settings");
      return { action: "cancel" };
    });
    await openConnectedApps(folder).remove(
      (await openConnectedApps(folder).list())[0]!.id,
      "settings",
    );
    expect(await allowedFirst.edit("peas")).toBeNull();
  }, 20_000);

  test("asks again after the user turns changes off", async () => {
    const app = await connect(newest, () => ({ action: "accept" }));
    expect(await app.edit("beans, peas")).toBeNull();
    expect((await openConnectedApps(folder).list())[0]?.changesAllowed?.from).toBe("app");
    await setChanges(false, "settings");
    expect(await app.edit("beans, leeks")).toBeNull();
    expect(app.questions).toHaveLength(2);
  });
});

test("refuses changes if the list of apps can't be saved", async () => {
  await writeFile(folder, "");
  const app = await connect(false, () => ({ action: "accept" }));
  expect(await app.edit("peas")).toBe(
    `Unable to edit \`${path}\`: this app's access couldn't be checked or saved. Nothing was changed. Try again.\nIf it fails again, tell the user what to change so they can do it themselves.`,
  );
  expect(await app.create()).toBe(
    `Unable to create \`${newFolder}\`: this app's access couldn't be checked or saved. Try again.\nIf it fails again, tell the user what to create so they can do it themselves.`,
  );
  expect(app.questions).toEqual([]);
  expect(await text()).toBe("beans\n");
});
