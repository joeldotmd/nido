import { describe, expect, test } from "bun:test";
import { ANSWER_SETTING_KEYS, defaultSettings } from "@nido/core";
import { audioDetailsLimits, listSettings, textLimits, trashRetention } from "./web-settings.js";

describe("the settings the Web app's answers follow", () => {
  // The Web app reloads its answers when one of `ANSWER_SETTING_KEYS` changes, so the answers
  // must read exactly those keys.
  test("are the keys the answers read", () => {
    const read = new Set<string | symbol>();
    const values = new Proxy(defaultSettings(), {
      get(target, key, receiver) {
        read.add(key);
        return Reflect.get(target, key, receiver);
      },
    });
    listSettings(values, false);
    textLimits(values);
    audioDetailsLimits(values);
    trashRetention(values);
    expect([...read].sort()).toEqual([...ANSWER_SETTING_KEYS].sort());
  });
});
