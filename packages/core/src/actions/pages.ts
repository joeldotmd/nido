import type { ActionFacts } from "./action.js";

const CREATES = {
  feature: "create",
  rights: ["create"],
  runsIn: "folder",
  reach: "folder",
  changes: true,
} as const;

const EDITS = {
  feature: "edit",
  rights: ["edit"],
  runsIn: "both",
  reach: "folder",
  changes: true,
} as const;

export const PAGE_ACTIONS = [
  { name: "create page", ...CREATES, turn: "together" },
  { name: "create project", ...CREATES, turn: "together" },
  { name: "create folder", ...CREATES, turn: "together" },
  { name: "create markdown", ...CREATES, turn: "together" },
  { name: "create file", ...CREATES, turn: "together" },
  // Creating the folder moves `<file>.md` to `<file>/page.md` without changing its text.
  { name: "page from file", ...CREATES, rights: ["create", "move"], turn: "alone" },
  // Uploads write files in the folder and a journal in `.nido`.
  { name: "upload", ...CREATES, runsIn: "both", turn: "receive" },
  { name: "upload check", ...CREATES, changes: false },
  { name: "text edit", ...EDITS, turn: "together" },
  { name: "text replace", ...EDITS, turn: "together" },
  // Restore creates a missing page or edits the page if it already exists.
  { name: "text restore", ...EDITS, rights: ["create", "edit"], turn: "steps" },
  // Moving blocks edits the source page, creates or edits destination pages and can update links
  // elsewhere.
  { name: "move blocks", ...EDITS, rights: ["create", "edit"], turn: "alone" },
  // Changing the title can also rename the page's folder.
  { name: "rename", ...EDITS, rights: ["edit", "move"], turn: "alone" },
  { name: "convert", ...EDITS, runsIn: "folder" },
  // Assigning an ID edits the page's text or a record in `.nido`.
  { name: "identify", ...EDITS },
  // Saving a value with an unlisted choice adds it to the Collection's page and needs edit there too.
  // That page can be outside the folder the caller can access, so `set` runs in both places.
  { name: "set", ...EDITS },
  { name: "unset", ...EDITS, runsIn: "folder" },
  { name: "fields change", ...EDITS, runsIn: "folder" },
  // Field changes can update items. View changes can update Collection blocks on other pages.
  { name: "collection change", ...EDITS },
] as const satisfies readonly ActionFacts[];
