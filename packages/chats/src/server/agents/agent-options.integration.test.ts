import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import type { ConfigOption } from "../acp/driver";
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

const own = { model: true, effort: true };
const chosen = { model: false, effort: false };
const read = () => readAgentOptions(folder, "claude-code");
const save = (...rest: [ConfigOption[], typeof own, { onlyFirst: boolean }?]) =>
  saveAgentOptions(folder, "claude-code", ...rest);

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
