import { describe, expect, test } from "bun:test";
import type { AgentOptionsAnswer, RecentChoice } from "../contract";
import type { ChatsHost } from "./host";
import {
  changeChat,
  currentEffort,
  currentModel,
  favoriteChoice,
  favoriteRows,
  recentRows,
  shortModelName,
  withModel,
} from "./options";

const low = { id: "low", name: "Low" };
const high = { id: "high", name: "High" };
const model = (id: string, name: string, efforts: { id: string; name: string }[] | null) => ({
  id,
  name,
  description: null,
  efforts,
  defaultEffort: efforts?.[0]?.id ?? null,
});
const big = model("big", "Big", [low, high]);
const small = model("small", "Small", []);
const unseen = model("unseen", "Unseen", null);
const options: AgentOptionsAnswer = {
  model: "big",
  models: [big, small, unseen],
  mode: null,
  modes: [],
  recent: [],
};
const optionsOf = (agent: string) => (agent === "one" ? options : null);
const choice = (
  model: string | null,
  effort: string | null = null,
  agent = "one",
): RecentChoice => ({
  agent,
  model,
  effort,
});

test("uses the chosen model, then the agent's default, then null", () => {
  expect(currentModel(options, "small")).toBe(small);
  expect(currentModel(options, null)).toBe(big);
  expect(currentModel(options, "gone")).toBe(big);
  expect(currentModel({ ...options, model: null }, null)).toBeNull();
});

test("keeps the effort level only if the new model lists it", () => {
  expect(withModel(choice("small", "high"), big)).toEqual({ model: "big", effort: "high" });
  expect(withModel(choice("big", "high"), small)).toEqual({ model: "small", effort: null });
  expect(withModel(choice("big", "high"), unseen)).toEqual({ model: "unseen", effort: null });
});

describe("recent choices", () => {
  const names = (recent: RecentChoice[], current: RecentChoice) =>
    recentRows(recent, current, optionsOf).map((row) => [row.model, row.effort]);

  test("show the agent's names for the model and effort", () => {
    expect(names([choice("small"), choice("big", "high")], choice("unseen"))).toEqual([
      ["Small", null],
      ["Big", "High"],
    ]);
  });

  test("exclude the current choice even when it comes from the agent's defaults", () => {
    const recent = [choice("big", "low"), choice("big", "high")];
    expect(names(recent, choice(null))).toEqual([["Big", "High"]]);
    expect(names(recent, choice("big", "high"))).toEqual([["Big", "Low"]]);
  });

  test("exclude unavailable models and unknown agents", () => {
    expect(names([choice("gone"), choice("big", null, "two")], choice("small"))).toEqual([]);
  });
});

test("uses the chosen effort level when available and falls back to the model's default", () => {
  const levels = [
    { id: "low", name: "Low" },
    { id: "high", name: "High" },
  ];
  const known = model("known", "Known", levels);
  expect(currentEffort(known, "high")).toBe("high");
  expect(currentEffort(known, null)).toBe("low");
  expect(currentEffort(known, "gone")).toBe("low");
  expect(currentEffort({ ...known, defaultEffort: null }, null)).toBeNull();
  const named = model("named", "Named", [{ id: "default", name: "Default" }, ...levels]);
  expect(currentEffort({ ...named, defaultEffort: null }, null)).toBe("default");
  expect(currentEffort(model("one", "One", levels.slice(0, 1)), null)).toBeNull();
  expect(currentEffort(model("none", "None", []), null)).toBeNull();
  expect(currentEffort(model("unseen", "Unseen", null), null)).toBeNull();
});

test("sends only the model and effort to the selected chat", async () => {
  const asked: unknown[] = [];
  const unused = () => Promise.reject(new Error("Not used here"));
  const host: ChatsHost = {
    get: unused,
    post: unused,
    postBytes: unused,
    delete: unused,
    patch: (path, body) => {
      asked.push([path, body]);
      return Promise.reject(new Error("Model not available."));
    },
    follow: () => ({ close() {} }),
  };
  // A recent choice includes an agent, but the chat already has one.
  await expect(changeChat(host, "CONV-1", choice("big", "high"))).rejects.toThrow("not available");
  expect(asked).toEqual([["/chats/threads/CONV-1", { next: { model: "big", effort: "high" } }]]);
});

test.each([
  ["Default (recommended)", "Default"],
  ["Default (Recommended)", "Default"],
  ["Opus (1M context)", "Opus (1M context)"],
  ["(recommended)", "(recommended)"],
])("shows %s as %s on the model button", (name, short) => {
  expect(shortModelName(name)).toBe(short);
});

describe("favorites", () => {
  test("resolves default model and effort before saving", () => {
    expect(favoriteChoice(choice(null), options)).toEqual(choice("big", "low"));
    expect(favoriteChoice(choice("big", "high"), options)).toEqual(choice("big", "high"));
    expect(favoriteChoice(choice("small"), options)).toEqual(choice("small"));
    expect(favoriteChoice(choice("unseen"), options)).toEqual(choice("unseen"));
    expect(favoriteChoice(choice(null), { ...options, model: null, models: [] })).toBeNull();
  });

  test("matches defaults and hides unavailable choices", () => {
    const saved = [
      choice("big", "low"),
      choice("big", "high"),
      choice("small"),
      choice("gone"),
      choice("big", "gone"),
      choice("big", "low", "two"),
      choice(null, "high"),
    ];
    const rows = favoriteRows(saved, choice(null), optionsOf);
    expect(rows.map((row) => [row.model, row.effort, row.current])).toEqual([
      ["Big", "Low", true],
      ["Big", "High", false],
      ["Small", null, false],
      ["Big", "High", false],
    ]);
    expect(favoriteRows(saved, null, optionsOf).some(({ current }) => current)).toBe(false);
  });
});
