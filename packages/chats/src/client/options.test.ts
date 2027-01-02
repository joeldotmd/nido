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
  splitModels,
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
    fileUrl: (path) => path,
    pdfPicture: async () => null,
    openFile: () => {},
    itemAddress: () => "",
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

describe("splitModels", () => {
  const listed = (...names: string[]) => names.map((name) => model(name.toLowerCase(), name, null));
  const split = (names: string[], current: string | null = null) => {
    const models = listed(...names);
    const { top, more } = splitModels(models, models.find(({ name }) => name === current) ?? null);
    return [top, more].map((part) => part.map(({ name }) => name));
  };
  const families = [
    "Default",
    "Opus 4.9",
    "Opus 5.6",
    "Opus 5.10",
    "Sonnet 5.5",
    "Sonnet 5",
    "Haiku 5.5",
  ];

  test("compares version numbers to pick the newest model in each family", () => {
    expect(split(families)).toEqual([
      ["Default", "Opus 5.10", "Sonnet 5.5", "Haiku 5.5"],
      ["Opus 4.9", "Opus 5.6", "Sonnet 5"],
    ]);
  });

  test("keeps the current model on top even when all five spots are taken", () => {
    expect(split(families, "Sonnet 5")).toEqual([
      ["Default", "Opus 5.10", "Sonnet 5.5", "Sonnet 5", "Haiku 5.5"],
      ["Opus 4.9", "Opus 5.6"],
    ]);
    const many = ["Default", "A 2", "B 2", "C 2", "D 2", "E 2", "A 1"];
    expect(split(many)).toEqual([many.slice(0, 5), ["E 2", "A 1"]]);
    expect(split(many, "A 1")).toEqual([
      ["Default", "A 2", "B 2", "C 2", "A 1"],
      ["D 2", "E 2"],
    ]);
  });

  test("shows the first five models when no name has a version", () => {
    const names = ["Default (recommended)", "Opus", "Sonnet", "Haiku", "Mini", "Nano"];
    expect(split(names)).toEqual([names.slice(0, 5), ["Nano"]]);
    expect(split(names.slice(0, 5))).toEqual([names.slice(0, 5), []]);
  });

  test("handles hyphenated versions and context variants but treats 4o as a name", () => {
    const names = ["GPT-6.3-astra", "GPT-6.1-astra", "GPT-6.3", "GPT-4o", "Opus 5.6"];
    expect(split([...names, "Opus 5.6 (1M context)"])).toEqual([
      ["GPT-6.3-astra", "GPT-6.3", "GPT-4o", "Opus 5.6"],
      ["GPT-6.1-astra", "Opus 5.6 (1M context)"],
    ]);
  });

  test("ignores dates when identifying the model family and version", () => {
    expect(
      split([
        "claude-opus-4-20250514",
        "claude-opus-4-6",
        "claude-sonnet-4-5-20250929",
        "claude-sonnet-4-20250514",
        "gpt-5-2025-08-07",
        "gpt-5.5",
      ]),
    ).toEqual([
      ["claude-opus-4-6", "claude-sonnet-4-5-20250929", "gpt-5.5"],
      ["claude-opus-4-20250514", "claude-sonnet-4-20250514", "gpt-5-2025-08-07"],
    ]);
  });

  test("keeps all models on top when the agent lists five or fewer", () => {
    const names = ["Default", "Opus 5.6", "Opus 5.5", "Sonnet 5.5", "Sonnet 5"];
    expect(split(names)).toEqual([names, []]);
  });

  test("keeps the plain name on top regardless of list order", () => {
    const twins = ["6.2 Sol (low)", "6.2 Sol (high)", "6.2 Sol", "6.2 Sol (max)"];
    expect(split([...twins, "6.3 Astra (low)", "6.2 Astra"])).toEqual([
      ["6.2 Sol", "6.3 Astra (low)"],
      ["6.2 Sol (low)", "6.2 Sol (high)", "6.2 Sol (max)", "6.2 Astra"],
    ]);
  });
});
