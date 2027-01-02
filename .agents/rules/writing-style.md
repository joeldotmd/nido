# Writing Style and Tone

## Purpose

Use clear, practical language and precise technical terms in code, documentation and user-facing text.

## The User's Exact Wording

When the user gives exact wording for any text (interface text, docs, messages, commit subjects), use it verbatim. Never reword, shorten or "fix" it. If it seems to break a rule here, ask the user instead of changing it.

## Voice

Write for the person reading the text. For technical discussions, docs, comments, and PRs, write like a pragmatic senior engineer talking to a teammate. For product users, use familiar, concise language that makes the action, state, or result clear without requiring knowledge of the implementation.

**Natural language first.** Write what you would say to the person looking at this screen. Start with the fact they need to understand or the choice they need to make. Keep ordinary articles, verbs, and contractions. A familiar short label is fine. Give a sentence as much room as it needs to sound natural.

People also read tool descriptions, errors, and help written for agents. Use full, natural sentences and avoid telegram style. If only a human may do something, use “a human” instead of “a person” when the reader is an agent.

Prefer familiar words. Say who does the work when that matters. “Choose a folder” usually says enough. Use “manually” when someone needs to distinguish a manual step from an automatic one.

Preserve names, commands, paths, and quoted diagnostics exactly. Explain technical failures in ordinary language. Quote a diagnostic only when the reader needs it. Keep the original available for troubleshooting.

Follow “The User’s Exact Wording” above. Otherwise, accuracy, safety, and natural speech take precedence over examples and preferred sentence patterns. Keep an existing sentence if the proposed edit makes it harder to understand.

- **Casual & direct**: Use plain, human language. Drop ceremonial, academic, or corporate-lawyer wording.
- **Zero fluff**: No marketing buzzwords, filler introductions, or robotic transitions.
- **Spelling**: Use American spelling.
- **Say what happens**: Describe the actual behavior and its effect on the reader. Don't write "walk" when you mean "reads every file inside". Follow `.agents/rules/commits-and-prs.md` ("Describe each feature by what it does") in all writing.

### Writing PRs

- **Writing PR descriptions**: Explain the change as you would to a teammate who hasn't seen the code. Use everyday words and full sentences that sound natural aloud. Leave out personal names, private details, internal labels and comparisons with other products.
- **Problem and Solution**: Use one or two sentences per section. Describe the problem someone encounters in the app, then explain what they'll see or be able to do now. If the change isn't visible, explain what could go wrong and how the change addresses it. Save other details for Changes or Notes, and include only what the reviewer needs.

  **Problem**

  If a reply doesn't start, you would only see the message you sent, without any explanation of what's going on.

  **Solution**

  Chats will now display the reason or error below the message from the user.

- Leave rebases, cherry-picks, review rounds and other process history out of the PR description. Use "How did you verify it works?" only for checks, their results and any important gaps.

### Before you finish writing

**Product text.** Read the whole interaction aloud with real values. Include the heading, message, buttons, and any text announced to a screen reader. Try one item, several items, a long path, and a missing name where they apply. Would you say this to someone who just tried the action? Can they tell what changed, what might have changed, and what they can safely do next? Close the original view and read any remaining notice again.

Compare the result with the old text. Explain what the edit improves. If the original is clearer, keep it.

**Docs and PRs.** Read your draft aloud as you consider these questions.

- Does a reader lose anything if this sentence goes?
- Could this sentence describe any other project?
- Would you say it like this to a teammate?

Use these examples to spot wording that gets in the reader's way. Don't score the draft, ban words or rewrite a sentence just because it matches a pattern. Make sure you can back up any reason or benefit you give.

| Watch for                             | Before                                                                                                                                   | After                                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A forced “not X but Y” contrast       | Accessibility is part of the feature, not a cleanup pass.                                                                                | Build in accessibility as you work on the feature.                                                 |
| A staged opener                       | This guide outlines core workspace structure and routing. Detailed standards live in `.agents/rules/`.                                   | You'll find the detailed rules in `.agents/rules/`.                                                |
| A closing line that repeats the point | Every line should earn its place.                                                                                                        | _Delete this line. The review checklist already asks what you can remove._                         |
| A vague claim                         | Useful for deadline-driven initiatives and phased deliveries.                                                                            | `milestones.md` lists active and completed milestones.                                             |
| Sales language                        | Provides seamless cross-pollination between work and personal notes with minimal navigation friction.                                    | Work and personal notes share the same folders.                                                    |
| Inflated importance                   | Crucial: Renders the actual Core backup result (.bak.1) rather than hardcoded .bak!                                                      | Since `.bak` already exists, setup should show the backup name Core used, `.bak.1`.                |
| Forced groups of three                | Meeting, sync, and cadence planning tracker for organizing upcoming discussions, reviews, and decisions.                                 | Use the agenda to plan what to discuss and decide at the meeting.                                  |
| Repeating the heading                 | **Tab shown after closing**<br>Tab that shows after you close the current one.                                                           | **Tab shown after closing**<br>Choose the last tab you used or the one beside the tab you close.   |
| Bold on every label                   | **Logos:** each agent's mark is its owner's official file, as published …<br>**Names:** an agent is named as the ACP Registry names it … | Chats uses the name from the ACP Registry and the agent's official logo when available.            |
| Too many lists                        | • `bun run typecheck` and `bun run format:check` pass.<br>• Not run: macOS and Windows (this PR's CI runs the tests there).              | `bun run typecheck` and `bun run format:check` passed. We left testing on macOS and Windows to CI. |
| An invented benefit or reason         | Ideal for users who require strict physical separation between employer/client data and personal life.                                   | Your work and personal files go in separate folders in the same Nest.                              |

Compare the draft with the original. Put back any reasons, limits, warnings or other details the reader needs, even if that takes a few more sentences. Smooth out anything that sounds clipped. Never add mistakes or slang to sound human.

---

## Current vs. Target Wording

When future direction differs from current implementation, label it directly:

```text
Current State
...

Target Direction
...
```

Do not write a future requirement in present tense if the repository does not implement it yet.

---

## Code Comments & Docstrings

Say what a reader might get wrong and why it matters. Usually one or two sentences are enough. Cut the backstory and anything the code makes clear. Keep contracts, safety limits, workarounds, bug links and license notices.

**Before**

```ts
// Only the first few refused hostnames help the owner (the one to add to NIDO_TRUSTED_HOSTS).
// Capping the list keeps a page that makes up endless subdomains (DNS rebinding) from growing
// memory and the log without limit.
```

**After**

```ts
// Limit how many distinct hostnames we log. A DNS rebinding attack can generate endless
// subdomains and fill both memory and logs.
```

---

## Documentation Rules

- **Use short sentences**: If a sentence gets hard to scan, split it.
- **Active verbs**: "Run tests", "Validate input", "Keep Core pure" (not "Verification shall be executed").
- **Say what to do, what not to do, and why**: Direct instructions save time.
- **Cut dead prose**: If a sentence doesn't state a rule, reason, constraint, or actionable fact, delete it.
- **Preserve historical context**: Don't delete real engineering rationale just because code changed; update it.

---

## Durations

Write a duration for its reader:

1. **Machine values and everything developers read** (code, config, CLI flags, CSS, docs, READMEs, code comments, `AGENTS.md` and `.agents/rules/`, commit subjects, PR titles and descriptions): the compact form, number and unit with no space. Units are `ms`, `s`, `m` and `h`: "140ms", "15s", "5m", "2h", "2h45m". Never "min", "hr" or "sec", and never "15 s" or "5 seconds".
2. **What users see in the CLI's output and the Web app:** whole words in a sentence ("every 5 minutes", "after 15 seconds"). Where room is tight (tables, badges, timings, status lines), use the compact form with no space: "72ms", "15s", "5m", "2h", "1d". Compound durations put a space between parts: "1m 30s", "2h 5m". The accessible label spells it out ("1 minute 30 seconds"). Never "min", "hr" or "sec".

Write a compact duration and its accessible label with Core's `formatDuration()` (`packages/core/src/durations.ts`), which returns both. Don't write another formatter.

Keep words for a vague amount that reads as normal prose ("a few seconds", "for hours").

Sources: the Microsoft Writing Style Guide (whole words in a sentence) and Go's duration format for machine values. Compact user-facing durations are a Nido convention.

---

## Error Messages

**In the app**, give only the reason in 2 to 5 words. Use the same words for the same problem everywhere. For example, “Chat not found.” or “Disk full.” If the cause is unknown, say what didn't happen (“Favorite not saved.”) or say “Unknown error.”

Keep “Unable to connect to the server.” and “Something went wrong.” exactly as written. Otherwise, leave out “Unable to …”. Name conflicts can take more than 5 words to name the existing item or its location (see rule 7 under [Interface Text](#interface-text)).

Give each detail the reader needs its own line below the error. Explain how to correct a field and include its limits. Say what finished before the failure. Keep confirmed counts separate from any warning about possible partial loss.

Suggest a next step only if it's available, safe, and useful. Check whether retrying could repeat a change. For example, below “Microphone access denied.” write “Allow the microphone for this site in the browser's settings.”

Check which operation returned the error. For `ENOSPC` while writing a file, say “Disk full.” When registering a folder watch, say “File watch limit reached.” Use the same words for `EACCES` and `EPERM`. Leave account details to the logs.

Never turn a failed check into a claim that something was deleted, that nothing changed, or that another app caused it.

Use the error code and details to write the message. Put the affected item, destination, limit, and any recovery instructions the reader needs on separate lines. Never split an arbitrary sentence at a colon. Keep raw exceptions, private paths, and parser output out of the app.

**In the CLI and logs**, keep the existing wording, including “Unable to …”. For new CLI messages, follow `cli-output.md`. For an ordinary refusal use “Unable to …” once, followed by a specific reason when known. “Unable to read `settings.json`: permission denied.” Keep command-specific formats for previews, warnings, partial results, and recovery instructions. In logs preserve diagnostic detail. A reason passed to another formatter needs no opener of its own.

### Say what happened, then what to do

Use this shape in every client, for errors and for messages about something that's paused, slow, or in use elsewhere.

1. **What happened:** one short sentence. Name the item or device if the reader can't tell which one it is.
2. **What to do:** the one step that fixes it, as an instruction. Leave this step out if there's nothing to do. Otherwise, end the error with an action the reader can take. Never end with a vague hint like “Keep it unchanged.”
3. **A less common case:** put its step on a separate line and start with when it applies, such as “If it's stuck, …”.

In the app, the first part is the title and the rest goes below it. In the CLI, both can share a line. Leave out how the feature works inside. Name an internal file only if the reader has to edit or delete it. When an existing format above already covers a message, keep that format.

| Avoid                                                                                                                         | Prefer                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| “notes” couldn't be moved back to `inbox` because an earlier undo was interrupted.                                            | **Couldn't move “notes” back**<br>An earlier undo didn't finish. Run `nido recover`, then try again. |
| Version history paused: less than 500 MB of disk space is left. Saving continues once there's more.                           | Version history paused: not enough disk space. Free up at least 500 MB to continue.                  |
| Versions are being saved by `studio`. If you no longer use that device, you can save from this one by deleting its lock file. | Versions are already being saved on `studio`. To save them here instead, stop Nido on `studio`.      |
| A move has been running for 30 minutes, so its files aren't being saved.                                                      | This move is taking longer than usual. Its files won't be saved until it finishes.                   |
| a file already exists there                                                                                                   | this file already exists in that location                                                            |
| projects can't take `text`                                                                                                    | projects don't accept text                                                                           |
| Read it again, then try again.                                                                                                | Read it and try again.                                                                               |

---

## Interface Text

These rules cover visible and spoken text. Keep shared setting titles, descriptions, choices, and units in `packages/core/src/settings/setting-choices.ts`. Use the shared limits and validation rules. Each client explains a problem where the reader encounters it. The Web app can refer to the field. The CLI can name the key and command. Use these rules for new and revised text in every client, including Settings, menus, dialogs, panels, forms, and empty states.

1. **Titles and labels:** Name the control or choice in sentence case. Put the distinguishing word early when that sounds natural. Use a noun for a quantity, a verb for an action, and a sentence for an explanation. Give each control a name that makes sense when heard alone. Leave off end punctuation for ordinary labels and headings. A welcome or empty-state prompt can be a natural question, with a question mark. Never make a label a sentence fragment that runs into its control (not "Warn before opening files larger than [5] MB").
2. **Switches:** Use a stable verb phrase for what happens when the switch is on, such as “Hide dotfiles”. Check both states by completing “When this is on, …” and “When this is off, …”. Explain a surprising off state in the description. Let the control announce its state. Leave “Turn on”, “Enable”, and “Disable” out of the label.
3. **Numbers and choices:** the label names the quantity or the choice ("Warning limit", "Sort order"). When a choice has two values, describe both values, not only one. The unit sits next to the field, not in the label. Give the amount and unit distinct accessible names tied to the setting. Read the selected value with its unit, including 1. For invalid input, give all the constraints needed to fix it in one try. Use the actual limits. Avoid repeating a value still visible in a single field unless it resolves ambiguity. Distinguish an invalid draft, which was never sent, from a save the app couldn't confirm.
4. **Descriptions:** Never start help text with “Let”. Give each setting a description that helps someone choose. Explain the effect, scope, or exception the label leaves out. If all it does is repeat the label, reconsider the label and description together. Explain what happens to existing items when a change can affect them. Use a second sentence when the consequence matters. For example, the current **Time in trash** description says “Choose how long items stay in the trash before they're deleted permanently. Applies to items already in the trash.” The current choice is **Never**. “Never delete automatically” is an example of a more explicit label, not a required change. In other descriptions, omit what the surrounding controls already make clear. Repeat a name or action when a notice can outlive its screen or a warning would otherwise be ambiguous. Avoid filler such as "Controls whether …", "This setting", or "This option", and implementation details such as keys or schemas unless needed by the reader.
5. **Same words everywhere:** Reuse established terms. Keep deliberate wording when a verb changes form. Write “Move to trash”, “Moved `docs/notes` to trash”, and “Replace moves the existing item to trash.” For location, write “This item is in the trash.” Keep a control's exact label when pointing to it. Say “Choose Empty trash” in instructions and “The trash couldn't be emptied” in a notice. Respect platform-specific terms in CLI output.
6. **Categories, groups and sections:** use short, natural names for the feature or things they hold. A section's name is never the same as its parent's name (not "Files › Files"). Sharing a word is fine ("Files › Hidden files").
7. **Errors:** Follow [Error Messages](#error-messages). Put correctable input errors beside the field and associate them with it for screen readers. Use a notice that identifies the item when the field closes. Avoid duplicate alerts for the same failure. Preserve any unsaved-work warning. For a name conflict, give the existing item’s kind when known. For example, **A file with this name already exists in “trip-plan”.** When the kind is unknown, say “An item”. At the top of a Nest use its display name, as in “An item with this name already exists in Personal.” Keep the attempted name if the field is gone or the app generated a different name. For a protected name, write **“.git” is a reserved name.** For a slash, write “A name can't contain `/`.” Preserve the path and any safe next step.
8. **Buttons and menu items:** use a clear action verb for actions ("Open anyway", "Restore defaults"). Use natural labels for choices, destinations, and submenus ("Date", "Main panel", "More options"). Match the opening action for a directly opened dialog. For a follow-up question, name the decision or problem, such as “Name already taken”. Explain what Replace will do to the existing item. For permanent deletion, state exactly which items and contents will be lost, including the active filter, and what happens to earlier versions when known. Use normal counts in prose. Give the confirmation button the action it performs.
9. **Names and paths:** Name the place when “there” or “here” is unclear. Avoid “only files in a Nest can be changed here”. In app sentences, put page, file, folder, Collection, and view names in curly double quotes. Also put the Nest name in curly double quotes when a message names its tab, as in **Closed “Personal”**. Leave names in lists, breadcrumbs, menus, and titles as they are, and show paths as code. A path in a message follows the backtick rule in `.agents/rules/cli-output.md` ("Basic rules"). For example, write **Renamed “notes.txt” to “draft.txt”** and **Moved `docs/draft.txt` to `archive/draft.txt`**. Show commands as code too. Preserve the meaningful part of a path, including its parent when it distinguishes items. Use a separate labeled line for a long path if needed. Read the sentence without relying on typography. Keep punctuation outside the value and handle backticks in names as data.
10. **Durations:** follow "Durations" above, rule 2 ("after 15 seconds", or "15s" where room is tight). Use calendar units as the setting defines them. Read a selected duration in the singular for 1 and the plural otherwise.
11. **Lists:** in a list of three or more, put a comma before the last "and" or "or" (the serial comma): "glass, inverted glass, or solid". Two items take no comma ("grid or list"). This applies to generated lists too.
12. **Pages:** Use sentence case in interface text and docs. Capitalize "Page" or "Pages" when it stands alone or starts a label, placeholder, screen reader name, or sentence ("Page", "Page name or link", "Pages list", "Pages moved to position 2 of 4"). Use lowercase after the first word ("Copy page contents", "Move this page to…", "3 pages", "Delete this page?"). Keep the capital, and leave out "Nido", when the type's name stands alone, as in a table's Type column ("Page", "Project"). Keep the capital too when a text names the Pages tab or view itself ("Closed Pages", "Move Pages up"). The Pages tab can include folders. Say “items shown under Pages” when the whole view is in scope.
13. **Block menu:** Call the menu you open by typing `/` the "block menu" in labels, tooltips, screen reader names, help text, and docs. Keep `/` when explaining which key to type.
14. **Collections:** Capitalize “Collection” and “Collections” except after the first word in menu items, button labels, and the titles of dialogs they open, as in “New collection”. Keep the capital in sentences.
15. **App name:** Leave "Nido" out of all interface text, including titles, labels, descriptions, dialogs, buttons, notices, tooltips, empty states, and what the CLI prints for people. Describe the action or what happens to the file, folder, or setting. Keep the name only to identify the app or its version (as on an About screen), show a command to type (`nido create`) or a path (`.nido`), or distinguish the app from something else. For file permissions, follow [Error Messages](#error-messages).

### Interface wording examples

| Avoid                                                              | Prefer                                                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Nido may automatically run files in this folder.                   | Files in this folder may run automatically.                            |
| Answers again from this message                                    | The conversation will restart from your edited message.                |
| Allowing this command also allows it with different arguments.     | Applies to this command with any arguments.                            |
| Sends right away and redirects the agent.                          | Send without waiting for the agent to finish.                          |
| The files follow your other edit, not this one.                    | Your files don't match this version of the conversation.               |
| Back to the chat                                                   | Back to chat                                                           |
| You don't have permission to open `docs/photos`.                   | Permission denied.                                                     |
| The folder `docs/photos` couldn't be opened.                       | Unknown error.                                                         |
| Let connected apps use your files.                                 | Allow connected apps to use your files.                                |
| Use `create_page` to make the page. Its ID is added automatically. | Use `create_page` to create the page, which automatically adds its ID. |

Sources: Nielsen Norman Group, "Toggle-Switch Guidelines" (https://www.nngroup.com/articles/toggle-switch-guidelines/); Microsoft Fluent 2, "Switch: usage" (https://fluent2.microsoft.design/components/web/react/switch/usage); and Tog's principle, cited by NN/g, that labels put their key words first.

---

## Principle

> Write for the reader. Clear, direct, natural, zero fluff.
