import { expect, it } from "vitest";
import {
  FIXED_TAB_KEYS,
  NEW_CHAT_TAB_KEY,
  tabNameInSentence,
  trashedTabKey,
} from "./workspace-context";

it.each([
  [FIXED_TAB_KEYS.trash, "Trash", "Trash"],
  [FIXED_TAB_KEYS.projects, "Projects", "Projects"],
  [NEW_CHAT_TAB_KEY, "New chat", "New chat"],
  ["Trash.md", "Trash", "“Trash”"],
  [trashedTabKey("1"), "Projects", "“Projects”"],
  ["/chats/1", "New chat", "“New chat”"],
])("names the tab %s, called %s, as %s", (key, label, name) => {
  expect(tabNameInSentence({ key, label })).toBe(name);
});
