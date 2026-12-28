import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import type { ConfigOption, SessionModes } from "../acp/driver";
import { readAgentOptions, saveAgentOptions } from "./agent-options";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-options-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const choices = (ids: string[]) => ids.map((id) => ({ value: id, name: id, description: null }));

function config(models: string[], model: string, levels: string[], level: string): ConfigOption[] {
  const option = { type: "select" as const, name: "Any", description: null };
  return [
    { ...option, id: "model", category: "model", value: model, choices: choices(models) },
    { ...option, id: "effort", category: "thought_level", value: level, choices: choices(levels) },
  ];
}

const own = { model: true, effort: true, mode: true };
const chosen = { model: false, effort: false, mode: false };
const read = () => readAgentOptions(folder, "claude-code");
const save = (...rest: [ConfigOption[], typeof own, { onlyFirst: boolean }?]) =>
  saveAgentOptions(folder, "claude-code", { config: rest[0], modes: null }, rest[1], rest[2]);

test("chat choices never overwrite the agent's defaults", async () => {
  await save(config(["a", "b"], "a", ["low", "high"], "low"), own);
  await save(config(["a", "b"], "a", ["low", "high"], "high"), chosen);
  await save(config(["a", "b"], "b", ["low"], "low"), chosen);
  const options = await read();
  expect(options?.model).toBe("a");
  expect(options?.models.map(({ defaultEffort }) => defaultEffort)).toEqual(["low", null]);
  expect(options?.models.map(({ efforts }) => efforts?.length)).toEqual([2, 1]);
});

test("clears the saved default when the agent drops that model", async () => {
  await save(config(["a", "b"], "a", ["low"], "low"), own);
  await save(config(["b"], "b", ["low"], "low"), chosen);
  expect(await read()).toMatchObject({ model: null, models: [{ id: "b" }] });
});

test("the startup check preserves previously saved models", async () => {
  await save(config(["a"], "a", ["low"], "low"), own);
  await save(config(["other"], "other", [], ""), own, { onlyFirst: true });
  expect((await read())?.models.map(({ id }) => id)).toEqual(["a"]);
});

test("ignores invalid JSON and replaces it on the next save", async () => {
  await save(config(["a"], "a", ["low"], "low"), own);
  await writeFile(chatsStatePlaces(folder).agentOptions("claude-code"), "{");
  expect(await read()).toBeNull();
  await save(config(["a"], "a", ["low"], "low"), own);
  expect((await read())?.model).toBe("a");
});

describe("modes", () => {
  const listed = (ids: string[], current: string) => ({
    current,
    available: ids.map((id) => ({ id, name: id, description: null })),
  });
  const modeOption = (ids: string[], value: string): ConfigOption => ({
    type: "select",
    id: "mode",
    name: "Mode",
    description: null,
    category: "mode",
    value,
    choices: choices(ids),
  });
  const saveModes = (config: ConfigOption[], modes: SessionModes | null, whose = own) =>
    saveAgentOptions(folder, "claude-code", { config, modes }, whose);
  const ids = async () => (await read())?.modes.map(({ id }) => id);

  test("come from the mode option, or from the old-style list", async () => {
    await saveModes([modeOption(["ask", "plan"], "ask")], null);
    expect(await read()).toMatchObject({ mode: "ask", models: [] });
    expect(await ids()).toEqual(["ask", "plan"]);
    await saveModes([], listed(["ask", "auto"], "auto"));
    expect((await read())?.mode).toBe("auto");
    expect(await ids()).toEqual(["ask", "auto"]);
  });

  test("a chat's own mode never becomes the agent's default", async () => {
    await saveModes([modeOption(["ask", "plan"], "ask")], null);
    await saveModes([modeOption(["ask", "plan"], "plan")], null, chosen);
    expect((await read())?.mode).toBe("ask");
    await saveModes([modeOption(["plan"], "plan")], null, chosen);
    expect((await read())?.mode).toBeNull();
  });

  test("are empty for an agent without any, and for a file saved before modes were", async () => {
    await save(config(["a"], "a", ["low"], "low"), own);
    expect(await read()).toMatchObject({ mode: null, modes: [] });
    const file = chatsStatePlaces(folder).agentOptions("claude-code");
    await writeFile(file, JSON.stringify({ version: 1, model: null, models: [] }));
    expect(await read()).toEqual({ model: null, models: [], mode: null, modes: [] });
  });
});
