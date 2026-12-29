import { describe, expect, test } from "bun:test";
import { ACTIONS, FEATURES, type ActionFacts } from "@nido/core/actions";
import { CHAT_ACTIONS } from "./actions";

const chatActions: readonly ActionFacts[] = CHAT_ACTIONS;

describe("Chats' actions", () => {
  test("share no name with each other or with Core's", () => {
    const names = [...ACTIONS, ...chatActions].map(({ name }) => name);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  test("have a known feature", () => {
    expect(chatActions.filter(({ feature }) => !FEATURES.includes(feature))).toEqual([]);
  });

  test("leave permission requests and risky modes to a person", () => {
    const personOnly = chatActions.filter(({ personOnly }) => personOnly);
    expect(personOnly.map(({ name }) => name)).toEqual(["chat mode approve", "chat answer"]);
  });
});
