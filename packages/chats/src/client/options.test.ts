import { describe, expect, test } from "bun:test";
import type { AgentOptionsAnswer, RecentChoice } from "../contract";
import type { ChatsHost } from "./host";
import { changeChat, currentModel, recentRows, shortModelName, withModel } from "./options";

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

test("sends only the model and effort to the selected chat", async () => {
  const asked: unknown[] = [];
  const unused = () => Promise.reject(new Error("Not used here"));
  const host: ChatsHost = {
    get: unused,
    post: unused,
    postBytes: unused,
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
