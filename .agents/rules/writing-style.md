# Writing Style and Tone

## Purpose

Use clear, practical language and precise technical terms in code, documentation and user-facing text.

## The User's Exact Wording

When the user gives exact wording for any text (interface text, docs, messages, commit subjects), use it verbatim. Never reword, shorten or "fix" it. If it seems to break a rule here, ask the user instead of changing it.

## Voice

Write for the person reading the text. For technical discussions, docs, comments, and PRs, write like a pragmatic senior engineer talking to a teammate. For product users, use familiar, concise language that makes the action, state, or result clear without requiring knowledge of the implementation.

**Natural language first.** Read the wording aloud. Rewrite anything awkward, robotic, repetitive, or unnecessarily formal. Prefer natural phrasing and clear meaning over rigid word counts or sentence patterns. Don't shorten text at the expense of accuracy or information the reader needs. Preserve the user's exact wording and deliberate terminology.

- **Casual & direct**: Use plain, human language. Drop ceremonial, academic, or corporate-lawyer wording.
- **Zero fluff**: No marketing buzzwords, filler introductions, or robotic transitions.
- **Exact technical precision**: Keep technical names, commands, types, and error strings exact, but make the surrounding sentences natural.
- **Spelling**: Use American spelling.
- **Plain words**: Prefer the common word. Write "manually", not "by hand".
- **Say what happens**: Describe the actual behavior and its effect on the reader. Don't write "walk" when you mean "reads every file inside". Follow `.agents/rules/commits-and-prs.md` ("Describe each feature by what it does") in all writing.
- **Writing PR descriptions**: Explain the change as you would to a teammate who hasn't seen the code. Use everyday words and full sentences that sound natural aloud. Leave out personal names, private details, internal labels and comparisons with other products.
- **Problem and Solution**: Use one or two sentences per section. Describe the problem someone encounters in the app, then explain what they'll see or be able to do now. If the change isn't visible, explain what could go wrong and how the change addresses it. Save other details for Changes or Notes, and include only what the reviewer needs.

  **Problem**

  If a reply doesn't start, you would only see the message you sent, without any explanation of what's going on.

  **Solution**

  Chats will now display the reason or error below the message from the user.

- Leave rebases, cherry-picks, review rounds and other process history out of the PR description. Use "How did you verify it works?" only for checks, their results and any important gaps.

### Before you finish writing

Read your draft aloud as you consider these questions.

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

Start an error message with "Unable to …", such as "Unable to read settings.json: permission denied.". Never start it with "Can't …", "Cannot …", "Couldn't …" or "Could not …". A plain reason that completes the sentence ("the drive couldn't be read") is fine.

A message that only states a fact, such as "The background monitor isn't supported on aix.", doesn't start with "Unable to …" when every caller that shows it to users puts its own "Unable to …" in front.

**Exception: messages in the app.** Name the thing first, then say what's wrong. Aim for two to five words. Messages beside a field may be longer when they tell you what to change, as in "A folder with this name already exists." or "`.git` is a reserved name." Write "Page not found.", "Not enough disk space.", or "Unknown error." Avoid "isn't there anymore", "It's unclear why", "There's no … with that ID", and "ran into a problem".

Use "Unable to …" only when the failed action itself explains why, as in "Unable to connect to the server." When Core gives a reason after "Unable to …:", show just the reason as a sentence. The CLI and logs keep "Unable to …".

---

## Interface Text

Every title, label, description, section and category name in Nido's interface follows these rules, in every client: the Settings window, menus, dialogs, panels, forms and empty states. Settings' text lives in Core (`packages/core/src/settings/setting-choices.ts`), so every client shows the same words.

1. **Titles and labels:** use the shortest natural wording that clearly names the thing or control, key word first. Prefer a noun phrase for a label. Use sentence case and no end punctuation for ordinary labels and headings. A welcome or empty-state prompt can be a natural question, with a question mark. Never make a label a sentence fragment that runs into its control (not "Warn before opening files larger than [5] MB").
2. **Switches:** the label describes the "on" state with a specific verb ("Hide dotfiles"). Read it aloud with "on/off" after it; if that doesn't make sense, rewrite it. The label never changes with the state. Don't write "Turn on", "Enable" or "Disable".
3. **Numbers and choices:** the label names the quantity or the choice ("Warning limit", "Sort order"). The unit sits next to the field, not in the label.
4. **Descriptions:** every setting has a description. For settings, tooltips, menus, notices, and other descriptions, say what the thing does in familiar words. Start with an action or an effect when that reads naturally. Prefer one short sentence ending with a period; a short phrase is fine when it reads better, especially for read-only information. Include a reason, condition, or extra sentence only when it helps the user understand the behavior, make a choice, or avoid a mistake. Prefer plain verbs such as "Use" or "Show" over "Enable" or "Disable"; switch labels keep rule 2's ban. Don't repeat information already visible in the title, buttons, or surrounding text. Avoid filler such as "Controls whether …", "This setting", or "This option", and implementation details such as keys or schemas unless needed by the reader.
5. **Same words everywhere:** one term per idea across titles, labels, descriptions and errors (for example "limit", "Source mode", "Pages list"). New text reuses the words Nido already uses for the same idea, especially deliberate wording. Don't invent a new phrasing for an existing idea.
6. **Categories, groups and sections:** use short, natural names for the feature or things they hold. A section's name is never the same as its parent's name (not "Files › Files"). Sharing a word is fine ("Files › Hidden files").
7. **Errors:** follow "Error Messages" above, including its exception for messages in the app: the reason and the value, shown next to the field or thing that caused it.
8. **Buttons and menu items:** use a clear action verb for actions ("Open anyway", "Restore defaults"). Use natural labels for choices, destinations, and submenus ("Date", "Main panel", "More options"). A dialog's title is the label of the button or menu item that opens it, word for word: the "Reset selections" button opens a dialog titled "Reset selections".
9. **Paths:** show a path in text as code. A path in a message follows the backtick rule in `.agents/rules/cli-output.md` ("Basic rules"). Breadcrumbs and lists of items keep their own look.
10. **Durations:** follow "Durations" above, rule 2 ("after 15 seconds", or "15s" where room is tight).
11. **Lists:** in a list of three or more, put a comma before the last "and" or "or" (the serial comma): "glass, solid, or dark glass". Two items take no comma ("grid or list").
12. **Pages:** Use sentence case in interface text and docs. Capitalize "Page" or "Pages" when it stands alone or starts a label, placeholder, screen reader name, or sentence ("Page", "Page name or link", "Pages list", "Pages moved to position 2 of 4"). Use lowercase after the first word ("Copy page contents", "Move this page to…", "3 pages", "Delete this page?"). Keep the capital, and leave out "Nido", when the type's name stands alone, as in a table's Type column ("Page", "Project"). Keep the capital too when a text names the Pages tab or view itself ("Closed Pages", "Move Pages up").
13. **Block menu:** Call the menu you open by typing `/` the "block menu" in labels, tooltips, screen reader names, help text, and docs. Keep `/` when explaining which key to type.
14. **Collections:** Always capitalize "Collection" and "Collections".
15. **App name:** Leave "Nido" out of all interface text, including titles, labels, descriptions, dialogs, buttons, notices, tooltips, empty states, and what the CLI prints for people. Describe the action or what happens to the file, folder, or setting. Keep the name only to identify the app or its version (as on an About screen), show a command to type (`nido create`) or a path (`.nido`), or distinguish the app from something else.

### Interface wording examples

| Avoid                                                          | Prefer                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| Nido may automatically run files in this folder.               | Files in this folder may run automatically.              |
| Answers again from this message                                | The conversation will restart from your edited message.  |
| Allowing this command also allows it with different arguments. | Applies to this command with any arguments.              |
| Sends right away and redirects the agent.                      | Send without waiting for the agent to finish.            |
| The files follow your other edit, not this one.                | Your files don't match this version of the conversation. |
| Back to the chat                                               | Back to chat                                             |
| Nido couldn't check `docs/photos`.                             | Unable to read `photos`.                                 |

Sources: Nielsen Norman Group, "Toggle-Switch Guidelines" (https://www.nngroup.com/articles/toggle-switch-guidelines/); Microsoft Fluent 2, "Switch: usage" (https://fluent2.microsoft.design/components/web/react/switch/usage); and Tog's principle, cited by NN/g, that labels put their key words first.

---

## Principle

> Write for the reader. Clear, direct, natural, zero fluff.
