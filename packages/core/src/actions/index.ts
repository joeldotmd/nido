// Keep all imports for this entry inside this folder.

import { HOME_ACTIONS } from "./home.js";
import { MOVE_ACTIONS } from "./moves.js";
import { PAGE_ACTIONS } from "./pages.js";
import { READING_ACTIONS } from "./reading.js";
import { SETTINGS_ACTIONS } from "./settings.js";
import { TRASH_ACTIONS } from "./trash.js";

export type { ActionFacts, FileRight } from "./action.js";
export { FEATURES, type Feature } from "./features.js";

/** For chat and agent actions, see `CHAT_ACTIONS` in `@nido/chats/contract`. */
export const ACTIONS = [
  ...READING_ACTIONS,
  ...PAGE_ACTIONS,
  ...MOVE_ACTIONS,
  ...TRASH_ACTIONS,
  ...SETTINGS_ACTIONS,
  ...HOME_ACTIONS,
] as const;

export type ActionName = (typeof ACTIONS)[number]["name"];
