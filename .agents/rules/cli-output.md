# CLI Output and Iconography

## Purpose

CLI output should be easy to scan without making each command invent its own formatting.

Core supplies facts, shared terms, and safe default messages. The CLI owns terminal layout and command guidance. The Web app can write its own sentence from the same facts.

## Basic rules

- Follow `writing-style.md` for human-facing wording. In listings, lead with the name and follow it with the type. For a command refusal, name the failed action and target once. Give a specific reason and any safe next step, as in [Say what happened, then what to do](writing-style.md#say-what-happened-then-what-to-do). Follow the command's documented output format for structured results.
- Keep type names visible in text. Icons are extra context, not the only signal.
- Reuse the shared CLI formatter and icon helpers.
- Do not add decorative icons to every field.
- Do not use Nerd Font or private-use glyphs as a requirement.
- Machine-readable output must stay icon-free.
- Name a command or path in a message inside backticks, for example ``Run `nido settings list` to see the settings.``
  Backticks mark literal paths and commands in shared messages. The Web app renders them as inline code (`InlineCodeText`). Shared formatting doesn't require identical sentences. Keep the deliberate daemon exception below.
- Exception: "Daemon not installed. Run nido daemon install first." is deliberate wording and stays as written, with "Daemon" and without backticks.
- Write durations in human-facing output as `writing-style.md` ("Durations", rule 2) says.
- When a human-facing path value is literally `.`, keep the literal path and annotate it as `. (Current path)`.
- Treat parenthesized content/type metadata such as `(Page)`, `(Folder)`, `(File)`, and `(Directory · Git repo)` as secondary information and render it with ANSI dim/faint styling when the terminal supports color. Keep the primary name at normal intensity; a path follows the rule on paths under Visual hierarchy.
- Use the shared semantic style helpers in `apps/cli/src/ui/style.ts`; commands should not choose raw colors independently.
- After a completed human-facing command in an interactive TTY, add two blank spacer rows before the shell
  prompt. Apply this once at the CLI command boundary rather than inside individual commands.
- Do not add that spacer to piped/redirected output or the interactive setup wizard. Interactive `nido read --raw`
  still gets terminal spacing; raw pipe/redirect output remains exact.
- For commands that only read, write results through `resultsOutput`. Stop searching when
  output closes. If the pipe closes, exit quietly. For any other write error, print one line on
  stderr (for example, "Unable to write the results: the disk is full.") and exit with code 1.

The following examples describe terminal output. Keep the command’s existing words, exit status, formatting, and recovery instructions. For the Web app, follow [Error Messages](writing-style.md#error-messages).

## Visual hierarchy

Color and emphasis communicate meaning rather than decoration:

```text
bold            primary heading/object name/text match
dim             secondary metadata, technical detail, scaffolding
green           success / ready state
yellow          warning / truncation / unresolved state
red             error / blocked / conflict state
cyan            actionable command, flag, active selection, path in a sentence, labeled field or group heading
gray            borders / table chrome
```

Rules:

- Keep names and paths in listings and trees at normal intensity. A path inside a sentence or a labeled field, or a path that heads a group (`nido pages`), gets the path style.
  `list` and `tree` dim the whole row of a Git-ignored or revealed item.
- Dim tree connector guides so hierarchy remains visible without competing with names.
- Dim UUIDs, schemas, representations, parenthetical type annotations, and informational traversal summaries.
- Use red for actual failure/blocking states. Do not make errors look like ordinary warnings.
- Use yellow for recoverable warnings and bounded-output notices.
- Highlight commands/flags the user can run next in cyan.
- Styling must degrade to the same readable plain text when color is disabled or unsupported.

## Color modes

Human-facing CLI output supports one global color policy:

```text
--color auto
--color always
--color never
```

Rules:

- `auto` is the default.
- Explicit `--color always|never` wins over environment detection.
- `auto` honors `FORCE_COLOR`, `NO_COLOR`, `CLICOLOR_FORCE`, `CLICOLOR=0`, and `TERM=dumb`.
- When Bun exposes ANSI capability detection, use it as the authoritative runtime probe so Nido behaves like Bun in the same terminal.
- Fall back to TTY detection only when Bun's ANSI probe is unavailable.
- Use `picocolors` only as the styling renderer after color capability has been decided by Nido.
- Never run token-formatting regexes over strings that already contain ANSI escapes. Format plain tokens first, then apply styling. Rescanning ANSI can corrupt CSI sequences and expose fragments such as `[36m`.

## Command shape

Which commands are one word and which are groups: `.agents/rules/cli-commands.md`. The
read-only navigation commands:

```text
nido inspect [path]
nido list [path]
nido tree [path]
nido projects
nido pages
nido find <name>
nido find [name] --text <text> [--regex] [--match-case]
nido read <path>
nido read --id <id>
nido history [path]
nido versions list [path] [--deleted] [--limit <n>]
nido versions show <version> [path]
nido versions diff <version> [path] [--against current|previous|<version>]
```

When the path is omitted for inspect/list/tree, these commands target the current directory. `read` requires an
explicit path or `--id <id>`, not both.

Every command that works on a Nest takes `--nest <name>` or `-n <name>`, where the name is the Nest's slug in any case. The command then runs from that Nest's top folder, so a relative path starts there. Without it, the current folder chooses the Nest. Commands about the Home or the computer (`setup`, `home`, `nest`, `daemon`, `monitor`, `settings`) don't take it: `nest unregister` names the Nest it removes as a plain word. `catalog refresh` reads it to pick the one Nest it refreshes.

Commands target items the same way everywhere:

- **A path** is the normal argument. A relative path starts in the current folder, or at the
  Nest's top folder with `--nest`.
- **`--id <id>`** targets any item by its ID instead of a path, wherever it is in the Home. It
  needs no Nest and ignores the current folder. An item that has gone is reported with its
  last-seen path.
- **`--nest <name>` / `-n <name>`** is the one scope flag (see above).
- Kind-specific options (for example `--template` or `--in` on `create`) stay on the commands that
  need them. Don't add a flag per kind (`--page`, `--folder`) to pick an item.
- Today `read` takes `--id`. Other commands that act on one item take it when they need an
  agent flow without a path.
- **`--`** ends the options: every word after it is an argument, as typed, even one that starts
  with `-` (`nido read -- -notes.md`). An extra word there is refused like any extra argument.

Filters take values. Use `--type <kind>` / `-t <kind>` on `list`, `tree`, `find`, `trash list`, and
`trash empty`. On `find`, `--text <text>` also filters files by their contents.

Commands that need the Nido Home, and `nido setup`:

- Use the Home saved by `nido setup` or `nido home use` in the user config locator (`nido/home.json` in the platform's user config folder). No environment variable chooses the Home; tests save a temporary locator with `temporaryLocatorEnv` and `useTemporaryHome` from `@nido/core/testing`. The current folder never chooses the Home; it still chooses the current Nest.
- `nido home use <path>` saves an existing Home in the same locator, without setup's questions (for example for a second account on the same computer). When the background monitor is installed, it moves it to that Home, running the copy of Nido the command ran from, and waits until it runs. When the Web app service is running, it restarts it; a stopped one stays stopped. If that fails, the Home stays saved and the command exits with failure. With no monitor installed, it still saves the Home, then warns in yellow on stderr that history and the IDs of moved files won't stay up to date, and to run `nido daemon install`. It refuses a folder that isn't a Home ("Unable to use `/tmp/plain`: it isn't a Home (it has no `.nido/home.json`).", the same words as `setup --home`), and keeps a locator in another format as a `.bak` file, as setup does.
- `nido nest adopt [folder]` makes an existing folder a Nest: it shows what it would write, `nest.json`, a missing `inbox/` or `archive/` (an existing one in any capitals counts), and the Home's list entry, then asks the person to type the Nest's slug. `nido nest unregister <name>` takes a Nest off the Home's list the same way and deletes no files. Both run Core's `adoptNest` and `unregisterNest`, which make every check before writing and refuse an account that doesn't own the Home. `--dry-run` writes nothing, works for any account, and starts with a line saying when the real run would be refused. There's no `--yes`.
- `nido delete <path>` and `nido trash empty` delete for good. They ask Yes or No in a terminal, with No selected, and with no terminal delete nothing and say what to run. There's no `--yes`.
- `nido versions on` asks Yes or No, with No selected, before a large first version. Without a terminal it changes nothing and names `--yes`, which skips the question but never the check for enough disk space.
- Text about version history comes from Core: `history-texts.ts` in `packages/core/src/versioning/` has the approved texts, and `history-texts-proposed.ts` and `look-back-texts-proposed.ts` those still to be approved.
- Add or remove a Nest only through Core's `adoptNest` and `unregisterNest`, as `nido nest adopt`, `nido nest unregister` and `nido setup` do. Never write `home.json` entries directly.
- Never ask a question without a terminal. Stop instead, and say what to run.
- Exit with failure when setup couldn't continue, and with success when it finished or the user chose to stop.
- Explain errors in plain words, never as a raw system error.
- Never recreate a Home on its own. When the saved Home is missing, finding it or creating a new one is the user's choice.
- Keep exact setup messages in the implementation and its tests (`apps/cli/src/commands/setup.test.ts`). Examples here illustrate the format unless explicitly marked as required wording.

Creation is `nido create <kind>`, with the kind as its first word:

```text
nido create page <name> [--in <path>]
nido create project <name> [--template <type>] [--in <path>]
nido create folder <path>
nido create markdown <path>
nido create file <path>
```

`directory` is the other word for `folder`. Help shows it inline in the command column, with
`folder` first:

```text
folder, directory <path>  Create a folder
markdown <path>           Create standalone Markdown (.md added when omitted)
file <path>               Create an empty ordinary file
```

Do not bury supported aliases only in descriptive prose.

`page` and `project` are semantic Nido objects. `project` uses the canonical Project Page/template contract; built-in template configurations are `general`, `software`, `research`, and `lightweight`, with `general` as the default. `folder`, `markdown`, and `file` are filesystem convenience operations. Standalone Markdown still normalizes as a Page when discovered; the create command does not inject identity/frontmatter merely because the user asked Nido to create the file.

Use `--in <path>` for child Page/Project placement. Do not expose the internal relationship word `parent` as the normal creation flag.

Do not expose semantic create types such as Area, Resource, or Task until Core implements their actual semantic/template contracts. CLI discoverability must describe capabilities that really exist.

Commands for existing content (see `.agents/rules/cli-commands.md` for their names):

```text
nido assess [path]
nido convert <target> <type>
```

`assess` is read-only analysis: detect what the content is, report Nido compatibility, explain whether changes are required, preserve identity, and surface conflicts. `convert` is an explicit mutation toward a named target type; currently `page` and `project` are supported.

Do not expose `materialize-page`, `adopt-plan`, or `import-plan` as public commands. Those were proving vocabulary rather than final UX.

`copy` and `move`:

- Expose them only through the safe-transfer contract: shared Core planning and execution, stale-state reinspection, no implicit overwrite or merge, durable recovery and audit state, and verification after the transfer. A copy asks for explicit approval; a move doesn't.
- When the target's name is taken, `--keep-both` moves or copies the item to the first free numbered name, such as "name (2)", and `--replace` moves the item there to trash first, right before the transfer runs. Without either, the Duplicate names setting decides: Keep both picks the first free numbered name and under Replace the item there goes to trash, without a question (a move in its own folder, a rename, still asks); a copy onto its own path always uses Keep both without asking, whatever the flags or the setting say, since Replace there would replace the original; under Ask every time a terminal asks Keep both, Replace or Cancel (Cancel selected) under "“notes.md” already exists in `inbox`.", as `nido trash restore` does; with no terminal it stops with "Unable to move `drafts/notes.md`: “notes.md” already exists in `inbox`." and "Add `--keep-both` or `--replace`." Both flags at once are refused. A Replace prints "Moved `inbox/notes.md` to trash" before the move's or copy's own line, and a Keep both move names the new place: "Moved `drafts/notes.md` to `inbox/notes (2).md`".
- For a blocked move or copy, follow the wording of `nido create`. For example, print "Unable to move `notes.md`: the folder `personal` doesn't exist". Print each reason once in red, without Core's conflict code. For a copy or a dry run, show the plan first.
- `--dry-run` is read-only. For a copy, `--yes` is explicit scripted approval, not a bypass of Core authorization. A move has no `--yes`.
- `nido move <from> <to>` moves right away, with no preview and no question. If a check fails, print one line per reason and stop. For a taken name, follow the rule above. When it's done it prints "Moved `<from>` to `<to>`", with the paths as typed, then "Run `nido undo <id>` to undo it.", with the transfer's ID. Links Nido can't fix break without a warning; `nido links --broken` lists them.
- `nido move --dry-run` shows the full preview. Its fields end with a Links field: "12 to update in 4 files: 3 moving, 1 staying", counting the files that move with it and those that stay, and leaving out a part that's zero ("5 to update in 2 files: 2 moving"). With nothing to update it says "None to update". It then lists every edit, grouped by file (the path, with "(moves with the folder)" in secondary text for a file that moves): the line number in secondary text, the link as written, then an accent arrow and the link as it will be. Links made into full paths and broken full paths updated to the new path appear only among the edits.
- Move and copy previews end with two yellow headings, "Links that will break: N" and "Files not updated: N". Omit empty groups. Line up the columns within each group. Show the path and line number, the link as written, and the reason in secondary text ("You chose not to update links"). For files, show the path and the reason in secondary text, followed by the link count in parentheses when known ("In a Git repository (2 links)"). List each unreadable folder once under "Files not updated" with "Unable to read folder".
- `--leave-links` (on `move` and `copy`) leaves every link as written, and `--leave-links-in <path>`, repeatable and written like the source, leaves the links in that file or folder; the preview lists each link they leave that will break. A copy omits links that still open the original or its copy from "Links that will break", even with `--leave-links`. It lists links that would open a different item. A file the preview listed that changed before the run blocks it with "Unable to move `notes.md`: `other.md` has links to update, but it changed before the move started. Try again." ("Unable to copy" for a copy). After "Moved:" and the Transfer ID, `nido recover` prints a Links field, "12 updated in 4 files". If any link updates failed, it lists those files under "Files not updated: N" in yellow, with the same format as the preview ("Changed during the move (1 link)").
- A Nido-owned move passes its move intent to reconciliation, so a copy-first move shows as one confirmed move in history. It carries every file, folder, Page and reference ID record in the moved subtree, across Nests too, in the same transaction and recovery contract.
- Copying content whose IDs are kept in records gives the copies fresh UUIDv7 identities, preallocated in the reviewed plan and reused during recovery.
- A copy gives each copied Page with an ID in its frontmatter, including every Page in a copied folder, a new ID in its file, the same one its copied record gets when it has one. The IDs are preallocated in the reviewed plan and written once the copy is verified, so recovery writes the same ones. A Page folder copy that Keep both names "name (2)" gets the same number in its saved `title:` ("Meeting notes (2)", and "Meeting notes (3)" for a copy of "meeting-notes (2)"); a number the name didn't have stays ("Budget (2026) (2)"); a move keeps its title. A copy of a chat's transcript, or of a folder holding one (`sources/conversations/nido-chats/`), is refused with `copy-would-duplicate-chat`: the transcript's folder is named after the chat. When Nido may not edit the copy (it lands in a Git repository below the Nest's top, the Page is read-only, or its ID can't be swapped safely), the new ID is saved in an ID record instead and the copied file is left as it was, mode included. A Page whose `nido:` block can't be read blocks the copy with `copy-would-duplicate-identity`.
- A copy edits its own files' links: a relative link reaches what the original's reaches, and a link to something copied with it, written as a full path or a name, leads to the copy. A Markdown link whose `nido:<id>` title names a copied Page gets the copy's new ID, and a path that leads to the copy; one naming anything else is left, since the ID finds the original. A link by name elsewhere, the original's files included, that would match the copy too once it's there gets the path it reaches now, the same edit a move makes; one no path can fix is listed as "Also matches the copy". A copied file whose original is read-only is listed under "Files not updated" with "Unable to save changes". The preview's Links field counts the copy's files as "copied" and the others as "staying" ("3 to update in 3 files: 1 copied, 2 staying"), each copied file is listed at its place in the copy with "(the copy)", and the result prints the same Links field as a move. A file that changed while the copy ran keeps its links and appears under "Files not updated" with "Changed during the copy (1 link)".
- Run `nido rename <page> <title>` through Core's `renamePage` without a preview or prompt. Print "Renamed `<from>` to `<to>` and set the title to “<title>”" or, if the folder stayed in place, "Changed the title of `<path>` to “<title>”". Print the undo command with the change ID on the next line. If Core refuses the rename, print its reason in red. If Core adds a number to the folder name, print the numbered path and the title as entered.
- Every command that changes files in a way that can be undone ends with "Run `nido undo <id>` to undo it.", in secondary text with the command in the command style, naming the change's ID: `move` and `copy` (the transfer's ID), `rename` (the move's, or the title change's when only the title changed), `trash add` (the trash entry's) and `trash restore` (the restore's own). For copies and moves from another Nest, add `--nest <slug>` to name the target Nest. For moves between Nests, show the command only if the saved Home lists both Nests. Omit it for moves from outside all Nests and for transfers finished by `nido recover`. A recovered transfer's record can't say whether Replace sent an item to the trash. `nido recover <undo ID>` ends with the redo line, as `nido undo` does.
- `nido undo <id>` ("Undo a change by its ID") runs Core's `undoChange` in the current Nest, or the one `--nest` names. It prints what it did in the words of the command that does it ("Moved `archive/notes.md` to `inbox/notes.md`", "Moved `inbox/notes.md` to trash", "Restored `inbox/notes.md`", "Restored the title of `trip-plan`"), one line per step, then "Run `nido undo <id>` to redo it." with the undo's own ID. A refusal prints Core's sentence in red ("Unable to undo: `archive/notes.md` has changed since the original command ran.") and exits 1. For moves between Nests, undo and redo work from either Nest. If an earlier undo of the change is unfinished in either Nest, print "An earlier undo was interrupted. You can finish it by running `nido recover <id> --nest <name>`." Name the Nest that holds the undo's journal, and leave out `--nest` if the saved Home doesn't list it. If the journal can't be read, print "An earlier undo was interrupted and its file is damaged. You can undo again after deleting `<path>`." Print `.nido/transactions/undos/<id>.json` when the command runs in the top folder of the Nest that holds it. Otherwise, or with `--nest`, print the absolute path. Name both Nests in the output ("Moved `Roadmap` from `Work` to `Personal`"). If the paths differ, include both paths ("Moved `Q1 roadmap` from `Work` to `plans/roadmap` in `Personal`"). If another item occupies the original path, print "Unable to undo: `Roadmap` already exists in `Personal`." If Personal is missing, Work prints “Unable to move `Roadmap` back to `Personal` because that Nest can't be found.” If Work is missing, Personal prints “Unable to move `Roadmap` back from `Work` because that Nest can't be found.” An undo that stops after some steps prints the steps that ran, the sentence, and "Run `nido recover <id>` to finish it.", with the undo's ID.
- A transfer that stops after it can no longer roll back prints "Recovery is required: run `nido recover <id> --nest <name>`.", naming the Nest that holds the transfer (the target's). `nido recover <id>` finishes it through Core's `recoverContentTransfer`: it rolls back a copy that stopped partway and finishes a transfer verified after it. With an undo's ID, it finishes that undo through Core's `recoverUndo`, printing each step and the redo line as `nido undo` does. Without an ID, `nido recover` lists the Nest's unfinished transfers, oldest first, with each one's ID, start time and what recovery will do. A transfer that a process is still running says "running" after its paths, in secondary text, and has no recovery line. A record it can't read prints in red as "Unable to read transfer <id> (`<path>`): …", with the first line of the reason, without hiding the others, and the command exits 1. Only files named for a transfer ID count as records. A rollback counts as success. If it kept copied files, print "Rolled back: the transfer stopped while copying." without saying that the copy was removed, then one line for each file after the transfer ID: "Kept `box/big/a.md` because its original was changed or moved." An undo that ends because of kept files prints Core's reason in red, then the same lines, and exits 1. An undo journal it can't read prints as "Unable to read undo <id> (`<path>`): …", as for a transfer; after the transfers it lists the unfinished undos, under "Unfinished undos: N", each with its ID, start time, how many of its steps are done and "Run `nido recover <id>` to finish it.". For a running undo, print "running" in secondary text after the original change ID and omit the recovery command. An ID that isn't a transfer's or an undo's, or that the Nest has nothing unfinished for, fails with "Unable to recover …", and one still running fails with "Unable to recover "<id>": it's still running."

`nido links --broken` ("List the current Nest's broken links") is read-only. It starts with "Broken links: 12 broken links in 4 files" in yellow, or "No broken links." in green, then lists each file's broken links under its path: the line number in secondary text, the link as written, and why in secondary text, in the Web app's words ("no item at this link", "this link points outside the Nest", "more than one item matches this link", "links that run code are not allowed due to security reasons", "links that open Office apps are not allowed due to browser security reasons", "the browser blocks links to files on this computer"). Files it couldn't read follow under "Not checked: 1 file" in yellow, with the move preview's reasons. The total line is repeated at the end, after "Not checked" when that's shown, so a long list still ends with it; when there's nothing else to show, "No broken links." appears once. Finding broken links isn't a failure, so it exits 0. `nido links` without `--broken` prints its help.

`nido convert <target> project` may promote a canonical Page with no semantic role into a Project in place: preserve the existing Page UUID, Page body, metadata other than `role`, and all children; add `role: project`; do not inject a Project template. Already-canonical Projects are idempotent. A Page that already carries a different semantic role (`area`, `resource`, `work-item`) must not have that role silently replaced.

Filesystem reconciliation uses:

```text
nido catalog refresh [--all | --nest <name>]
nido history [path] [--limit <n>]
nido identify <path>
nido daemon
nido daemon <install|status|stop|restart|uninstall>
nido monitor
nido monitor <install|status|stop|restart|uninstall>
```

`catalog refresh` and `history`:

- `catalog refresh` ("Refresh the catalog with changes made in your Nests outside Nido's apps") runs shared Core reconciliation. Inside a Nest it refreshes that Nest; anywhere else, such as the Home folder, every Nest. `--all` refreshes every Nest from anywhere, and `--nest <name>` or `-n <name>` the Nest with that slug. With more than one Nest, each Nest's result follows its slug.
- It starts with "Catalog created" or "Catalog refreshed: no changes", "… 1 change", "… 3 changes". Each problem prints in red as Core words it, without its code: "Unable to …", the reason, and the path in backticks ("Unable to read the metadata of `notes/plan.md`: its ID isn't valid."). Core keeps these words in `catalog-finding-text.ts`, and the metadata one in `page-metadata.ts`.
- If the Nest’s item ID records use the old format, stop the refresh and print Core’s error. Leave that Nest unchanged.
- When the refresh repaired ID records that had lost their item, the next line says what it did, in plain text: "Reconnected 2 IDs to items that had moved. Marked 3 old IDs missing." Each sentence shows only when its count isn't zero ("1 ID", "1 old ID" for one). A repair isn't a problem, so it never prints in red.
- The catalog lives in the Nest's `.nido/catalog/` folder. Core moves an older Nest's `.nido/reconciliation/` folder there before taking the catalog or item ID lock or creating the turn ticket folder, whichever comes first. Until then, Core reads the old index without moving it.
- Messages that name the folder or the background monitor's job say "catalog" and "cataloging", such as "last cataloged" in `nido daemon status`.
- `history` reconciles the current Nest before reading the content event log, so the user never waits for the watcher's debounce.
- Show history as a timeline with readable local dates and times, never raw ISO timestamps: oldest at the top, newest at the bottom, also when not paged. Interactive paging opens at the bottom.
- Each event line has a bold action and the content icon and name, with the full path on the next line: directory prefixes secondary, the filename at normal intensity, move arrows in the shared accent style.
- Use friendly source labels: `Nido` for changes Nido made, `Background monitor` for what the background monitor found, and `Catalog refresh` for what any other catalog refresh found, such as `nido catalog refresh` or the refresh before a read. Don't leak internal names such as `daemon` into ordinary history output.

`versions list`, `show` and `diff`:

- `versions list` uses the timeline, order, limit and pager of `history`. When the limit leaves some out, the line below the heading says so.
- Show 8 characters of a version's ID. Accept any beginning of at least 4 that fits one version.
- A path means the item. If a version has no file at that path, follow the item to where it was. The path of a page's folder means its `page.md`. For any other folder, `show` lists the files that it had, and `diff` compares all files in it.
- `versions show <version> <path>` writes the exact bytes when the output isn't a terminal. In a terminal, a file that isn't text, or is too large, gets an error with the command that saves a copy.
- `versions diff` puts the older side first. Lines start with `+` or `-`, and color only adds to these signs. It shows three unchanged lines around each change.
- Without a path, `versions diff --against <version>` compares every file that differs between the two versions. Against the current files, it compares the files that the version changed, and the first line says so.
- Leave the files in `.nido` out. Lists give their number, and `diff` says when nothing else differs.

Interactive history paging is based on rendered terminal height, not a fixed event count. If history fits in the current TTY, print normally. If it exceeds the visible terminal rows, open Nido's pager with the newest history visible at the bottom, keep the History header visible, support arrow keys, PgUp/PgDn, Home/End (plus `j`/`k`, space/`b`, `g`/`G`), and exit with `q`, Esc, or Ctrl-C. Long lines must count wrapped terminal rows when deciding whether paging is needed. Piped/non-TTY output must remain ordinary non-interactive text. The default history data cap is the latest 100 events; `--limit` remains the explicit override.

Use Bun's native `Bun.wrapAnsi` for pager row calculation/wrapping. Nido already requires Bun, so do not add a separate ANSI-wrapping package for this behavior. Keep regression coverage for plain/ASCII fallback output, ANSI styling, ordinary emoji/icons, CJK/full-width content, combining Unicode, ZWJ emoji, and long paths.

History and identity:

- For a path with durable identity, history follows that identity across earlier paths.
- For un-identified content, history may follow confirmed moves back to the item's creation, also after it's deleted, but stops at later path reuse. "Identity continuity" in `identity.md` says what proves an item is the same.
- When a missing identity and a present one share a path, the present one is the default history target.
- `identify` ("Give an item a stable ID") runs Core's `ensureItemId`, the rule the Web app will also use when it opens an item. Markdown keeps its ID in its `nido:` frontmatter, except inside a Git repository below the Nest top or when the frontmatter can't be edited safely or the account can't write it. Everything else keeps its ID in a record in `.nido/content/` (see "Where item IDs are kept" in `identity.md`). It prints where the ID was kept (`frontmatter` or `records`), and refuses anything inside `.nido` or `.git`.
- "Identity continuity" in `identity.md` covers IDs for discovered content and what `active` and `missing` records mean.

Normal CLI reads should remain correct when the daemon is unavailable: reconcile on demand before read operations when no monitor that's running and responding is keeping the Nest fresh. Nido-owned mutations should likewise trigger reconciliation directly or use the running daemon rather than depending solely on raw watcher delivery. "Background monitor" in `background-jobs.md` says when `nido daemon stop`, `install` and `uninstall` return. `nido daemon restart` stops the monitor and starts the installed service as it is, still running the copy of Nido it was installed from; it refuses when the service isn't installed.

`nido daemon status` starts with one sentence that names the copy of Nido the monitor runs from and its state in lower case: "Background monitor is running the installed copy (`/opt/nido/<version>`) and is up to date." or "Background monitor is running the dev build from `<checkout>` and is catching up.". Without a status, or with one from a monitor that doesn't name its copy, it starts with "Background monitor:" and the state's word from Core instead: "Up to date", "Catching up for 12 seconds", "Not responding", "Stopped" or "Not installed". Not responding adds "Its last heartbeat was 2 minutes ago." Each state but the first two then says what to run: "Run `nido daemon restart` to restart it." (Not responding), "… to start it." (Stopped) or "Run `nido daemon install` to install it.". If the monitor stopped with changes still pending, the "Stopped" message replaces the usual restart instruction with "Some recent changes aren't in your history yet. You can add them by running `nido daemon restart`." When a monitor from before the state folder still runs for this Home, it says "An older version of the background monitor is running for this Home. Run `nido daemon restart` to replace it." in place of that step. When only its `.nido/daemon/` folder is left, a secondary line says "`.nido/daemon/` is from an older Nido and isn't used anymore. You can delete it once every computer that uses this Home runs this version." While a dev build holds the monitor and the installed one is paused, the sentence ends with "The installed background monitor (`<folder>`) is paused in the meantime.", or, once the dev build's monitor has stopped, reads "Background monitor from the dev build (`<checkout>`) has stopped. The installed background monitor (`<folder>`) stays paused until you stop this dev build."; neither says what to run, since stopping the dev build brings the installed one back. While there's a process, `PID: <pid>` and one line per Nest follow: "personal: catching up for 12 seconds" or "work: up to date, last cataloged 3 minutes ago". Times are words, never raw ISO times.

`nido web` ("Run the API and the Web app here, until Ctrl+C") runs the copy of Nido its own code is in, on the saved Home, until Ctrl+C. It takes `--port <n>` ("Use this port. Fails if it's taken."). Ports and texts live in `apps/cli/src/commands/web-plan.ts`; it starts and stops the processes in `web.ts`.

- **A checkout runs a dev build:** the API and its background monitor with `bun --watch`, and Vite in front of the API. The page's port is the first free one of 6440–6449, or of the range `NIDO_WEB_DEV_PORTS` gives (`6450-6459`). Once all three answer it prints "Dev build from `<checkout>`. Using Home at `<home>`.", then "Web app: http://127.0.0.1:<port>", then "Also trusts: <hostnames>" when there are any, and then the monitor's own sentences ("Background monitor" in `background-jobs.md`).
- **An installed copy runs one process:** the API serving the built Web app on 6436. It never touches the monitor. It prints "Nido <version>, installed in `<folder>`. Using Home at `<home>`." and the same two lines. At Ctrl+C it prints "Web app stopped."
- "Also trusts:" lists the hostnames from where `authentication-authorization.md` says each mode reads `NIDO_TRUSTED_HOSTS`.
- A taken port, or a range with none free, is an error, never a move to another port: "Unable to start the Web app on port 6440: another program is using it." or "Unable to start the Web app: ports 6440–6449 are all in use. Choose another one with `--port <n>`.". A bad `--port` or `NIDO_WEB_DEV_PORTS` says what it should be.
- When one of the three ends, the rest stop, and it says which one: "The API stopped, so this dev build has stopped too." (or "The Web app's dev server …", "The background monitor …"). After a stop it prints the dev build's stop sentence once the installed monitor runs again; when another `nido` command stopped its monitor, that line is the last.
- When the Web app doesn't answer within 60 seconds of starting, everything stops: "The Web app didn't start within 60 seconds, so this dev build has stopped."
- A dev build whose monitor a newer one took over keeps its API and Web app until Ctrl+C.
- When the installed copy's port is taken because its Web app service already runs there, `nido web` says so and exits: "The Web app service is already running." then "Web app: http://127.0.0.1:6436".

When no browser is signed in, `nido web`, `nido web install`, and `nido web restart` print this after startup.

```text
No browser is signed in. Run `nido web pair` to add one.
```

`nido web pair [--port <n>]` requires a terminal. Start refusals with “Unable to add a browser:” and give the reason. Keep the link and code on their own lines. Use the accent color for the link, heading style for the code, and secondary text for the expiry.

```text
<QR code>
Scan the QR code or open the link below
<link>

Enter this code if prompted
<code>

One-time use. Expires in 10 minutes.
```

If the terminal is too narrow for the QR code, omit it and start with “Open the link below”.

`nido web <install|status|stop|restart|uninstall>` manages the Web app's background service, as `nido daemon` does the monitor's. The service and its texts live in `apps/cli/src/commands/web-service.ts`. Linux and macOS only: elsewhere each action says "Unable to <action> the Web app service: it isn't supported on Windows yet." (or the platform's name). Errors start with "Unable to <action> the Web app service:", unless they already start with "Unable to"; for `status` that's "Unable to check the Web app service:".

- `install` only works from an installed copy. A checkout gets "… `<checkout>` is a dev build, and the service only runs the installed copy. Run `nido web` instead.", and a copy with no build the API's own "Unable to serve the Web app: no build in `<folder>`. …". It writes `nido-web.service` (launchd: `com.nido.web`) beside the monitor's, running the copy's real folder on 6436 with `web.env`, stops one already installed, refuses a port another program uses (the same sentence as `nido web`), and returns once the Web app answers: "Web app service installed and running: `<file>`" then "Web app: http://127.0.0.1:6436".
- `status` goes through the service manager: "Web app service is running from `<folder>`.", the address and `PID: <pid>`; or "Web app service is installed but not running. Run `nido web restart` to start it."; or "Web app service isn't installed. Run `nido web install` to install it.".
- `stop` waits until the port is free, at most 5 seconds: "Web app service stopped." or "Web app service isn't running.". It starts again at the next boot or login, or with `restart`.
- `restart` refuses when it isn't installed ("… it isn't installed. Run `nido web install` first."), and waits up to 10 seconds for the Web app to answer: "Web app service restarted." and the address. A wait that runs out says "Unable to start the Web app service within 10 seconds. Run `nido web status` to check." (or "Unable to stop the Web app service within 5 seconds. Run `nido web status` to check.").
- `uninstall` stops it first, then removes it: "Web app service removed: `<file>`", or "Web app service isn't installed.".
- `nido home use` restarts the service when it's running, since its API reads the saved Home only at start: "The Web app service is now running for this Home.". A stopped one stays stopped, and reads the new Home when it next starts.
- `--port` doesn't go with a service action: "Unable to use `--port` with `nido web install`: the Web app service always uses port 6436.". An unknown action gets the shared line for a wrong action (`cli-commands.md`, "Wrong actions").

Settings use:

```text
nido settings <list|get|set|unset|validate|path|schema> [...args]
```

- Read and change `settings.json` only through shared Core settings behavior.
- `get` and `list` show the CLI's effective values. `set` and `unset` pass `client: "cli"` to Core's settings edit, so a key a client may set (`CLIENT_OVERRIDABLE_KEYS`) is saved in and removed from the `"[cli]"` block and every other key stays shared. The CLI doesn't repeat that rule, and its own messages never mention another client.
- When settings.json has errors, never present a default as the user's setting: `get` and `list` explain on stderr and exit 1. `validate` exits 1 too.
- `set` parses the value as JSON first and falls back to the plain string. `set` and `unset` keep the file's comments and formatting, and refuse to save over a file with errors.
- Messages name `settings.json`, never an absolute path; only `path` prints the full path.
- For an invalid value, name the key, the rejected value when safe, and the accepted values or range. For an unconfirmed write, say what to check with `nido settings get <key>`.
- The usage comes from the one table of actions in `apps/cli/src/commands/settings.ts`.

## Folder wording

Core still uses `kind: "container"`.

The CLI should use normal filesystem language:

```text
Windows       Folder
Linux/macOS   Directory
```

Do not show `Container` as the normal human-facing label.

Other type labels stay:

```text
Page
File
Reference
Symlink
Invalid reference
Unsupported
```

## Icons

The Unicode set lives in `apps/cli/src/ui/icons.ts`.

Keep the source ASCII-only. Define Unicode symbols with escapes such as `\u{1F4C4}` instead of pasting literal emoji into TypeScript. We already hit a Windows/editor path that silently turned literal emoji into `?`.

Use one meaning per icon:

```text
Page                \u{1F4C4}
Project             \u{1F4CA}
Directory / Folder  \u{1F4C1}
File                \u{1F4CE}
Reference           \u{1F517}
Symlink             \u2197\uFE0F
Warning / conflict  \u26A0\uFE0F
Unsupported         \u2753
Success / ready     \u2705
Unchecked           \u25CB
System              \u2699\uFE0F
Transfer            \u2192
```

Every semantic icon also needs an ASCII fallback:

```text
[P]    Page
[PJ]   Project
[D]    Directory / Folder
[F]    File
[R]    Reference
[L]    Symlink
[!]    Warning / conflict
[?]    Unsupported
[OK]   Success / ready
[-]    Unchecked
[SYS]  System
->     Transfer
```

Do not make a second icon vocabulary in another command.

## Icon modes

Human-facing content, discovery, and creation commands support:

```text
--icons auto
--icons unicode
--icons ascii
--icons none
```

Rules:

- `auto` is the default.
- `auto` uses the CLI terminal detector and chooses Unicode or ASCII.
- `unicode` forces the Unicode set.
- `ascii` forces the portable fallback set.
- `none` removes icon markers but keeps all text meaning and layout.
- Reject unknown values before running the command.
- Icon mode changes presentation only. It must never change Core behavior.

Terminal detection is best-effort. A terminal can support Unicode while its current font still misses a glyph. That is why `--icons ascii` always needs to work.

Keep detection code in the CLI. Core should not care what terminal is running.

## List output

`list` is the compact scanning view.

Use:

```text
<icon>  <name padded to one column>  (<Type>)
```

For example, Unicode mode should visually read like:

```text
<page>  project        (Page)
<dir>   ordinary       (Directory)
<page>  notes.md       (Page)
<file>  report.pdf     (File)
<ref>   app.nido-ref   (Reference)
<link>  shortcut       (Symlink)
<warn>  broken.ref     (Invalid reference)
```

ASCII mode:

```text
[P]  project        (Page)
[D]  ordinary       (Directory)
[P]  notes.md       (Page)
[F]  report.pdf     (File)
```

Rules:

- Show the entry name, not the full path.
- Keep the type in parentheses.
- `list` and `tree` leave out what the hidden-file settings hide, read for the `cli` client:
  `files.hideDotfiles`, `files.hideGitIgnored` and the `files.hide` patterns, which by default
  cover `Thumbs.db`, `desktop.ini` and `~$` Office lock files. A Page folder's `page.md`, `.nido`
  and a repository's `.git` are hidden whatever the settings say; `--show-hidden` shows them. A
  hidden folder given by path still shows what's inside. Patterns match Nest-relative paths, even
  when run from a subfolder. With no Home set up, the defaults apply. When the saved Home can't
  be found, or its settings.json can't be used, the defaults apply after a yellow warning on
  stderr ("Unable to find your Home at `/media/drive/nido`. If it's on a drive, connect it and try
  again. If you moved it, run `nido home use <path>`."), so piped output stays clean. A moved
  Home goes through `home use`, which also moves the background monitor to it. The same goes for
  `find`, `pages` and `projects`.
- Flags change the rules for one command: `--hide-dotfiles` and `--no-hide-dotfiles`,
  `--hide-git-ignored` and `--no-hide-git-ignored`, and `--hide <pattern>`, which is repeatable
  and adds to `files.hide`. `--show-hidden` shows everything the rules hide.
- `--type <kind>` or `-t <kind>` on `list`, `tree` and `find` shows only items of that kind:
  `page` (either representation), `project`, `folder` (or `directory`), `file`, `markdown`
  (standalone Markdown) or `reference` (broken ones too). It is repeatable, and an item of any
  of the kinds shows. It works after the hidden-file rules, and what it leaves out isn't counted
  as hidden. Core's `matchesItemTypes` decides, so every client filters the same way.
- `--pages-only` on `list` shows only pages in folder form, Markdown files directly inside a
  Collection, and the folders with one somewhere below. Other standalone Markdown files are left
  out. Core's `pageFolders` decides, from the Nest's catalog and the heads of its page folders, so
  it needs a folder inside a Nest; outside one it stops with
  "Content list failed: Current path is not inside a registered Nido Nest". It works with
  `--type` and the hidden-file flags.
- Dim Git-ignored rows and rows `--show-hidden` reveals. Git-ignored rows also say `Ignored` in the
  parenthesized type.
- Sort each folder by `explorer.sortOrder`; by default, folders first, then by name.
- Align the opening parenthesis across the current list.
- Calculate padding from the name column, not icon width.
- Keep the icon/marker in its own prefix.
- In `none` mode, do not leave fake icon-column spaces behind.
- In `ascii` mode, pad the icon column to the widest icon in the listing, so `[P]` rows line up
  with `[PJ]` rows. Unicode icons aren't padded: how wide they show depends on the terminal.
- A Page that is a Project (`role: project`) gets the Project icon wherever the CLI knows its
  role: `projects`, `pages`, `find`, `create project` and `convert … project`. `list`, `tree`,
  `inspect` and `history` read entries that don't carry the role yet, so they show a Project as a
  Page.
- Pages in folder form show their titles in `pages`, `projects`, `find`, and `inspect`. Markdown
  files directly inside a Collection also show their titles in `pages`, `find`, and `inspect`. Other
  standalone Markdown files keep their file names. `list`, `tree`, and `history` keep names and
  paths.

## Projects output

`nido projects` lists the current Nest's Projects, from any folder inside it, by name. Each row
shows the Project's title, then its Nest path, since Projects come from across the Nest:

```text
[PJ]  General Project   projects/general-project   (Project)
[PJ]  Software Project  projects/software-project  (Project)

Hidden projects (1)
[PJ]  Old Project       .archive/old-project       (Project)
```

- The same hidden-file rules and flags as `list` apply. Projects they hide are left out; with
  `--show-hidden` they follow as dimmed rows under a dimmed `Hidden projects (n)` heading, which
  is left out when there are none.
- Git-ignored rows are dimmed and say `Ignored` in the parenthesized type, as in `list`.
- Align the paths and the opening parenthesis across both groups.
- Outside a Nest, it stops with "Projects failed: Current path is not inside a registered Nido
  Nest".

## Pages output

`nido pages` groups the pages in the current Nest by folder. Each folder has a heading followed by
its pages. Both follow `pages.sortOrder`, which has **Sort by** and **Order** but no **Folders** option.
Each heading is the folder's real Nest path, as written on disk, in the path style, or the
Nest's name in bold for Pages at the Nest top. The rows stay plain.
By name or kind the folders keep tree order, reversed for Z to A; by a date or size a folder sits
where its first page falls. Each row shows the title, Nest path, and type. Markdown files directly
inside a Collection show their titles. Other standalone Markdown files show their file names.

```text
areas
[P]   Health           areas/health              (Page)
[P]   Notes            areas/notes               (Page)

inbox
[P]   quick-note.md    inbox/quick-note.md       (Page)

projects
[PJ]  General Project  projects/general-project  (Project)
```

- The same hidden-file rules and flags as `list` apply; rows they reveal are dimmed.
- Align the paths and the opening parenthesis across all groups.
- `--pages-only` lists only pages in folder form and Markdown files directly inside a Collection.
  Other standalone Markdown files are left out.
- With no pages it prints "No pages yet."
- Outside a Nest, it stops with "Pages failed: Current path is not inside a registered Nido
  Nest".

## Find output

`nido find` searches the whole Nest. Outside a Nest, it searches the current folder
and its subfolders, skipping Git-ignored items unless you pass `--no-hide-git-ignored`.

- Only `*` makes the argument a pattern. Quote patterns so the shell passes them as one argument.
  `"*.md"` matches names at any depth. A pattern containing `/` matches the whole path from
  the Nest's top or, outside a Nest, from the current folder. Leave off the leading `/`.
- Names and patterns ignore case. Names also ignore accents.

### Find by name or pattern

Without `--text`, a name search shows exact matches first, then names starting with the search
text, then other matches. `explorer.sortOrder` orders each group and the full list of pattern matches.

Rows show the title for pages in folder form and Markdown files directly inside a Collection.
For everything else, they show the name. The relative path and type follow.

```text
[P]  Notes      areas/notes                     (Page)
[D]  notes      projects/general-project/notes  (Directory)
[F]  notes.log  inbox/notes.log                 (File)
```

- The same hidden-file rules and flags as `list` apply; rows they reveal are dimmed.
- `--type <kind>` keeps only matches of those kinds, before the limit.
- It shows the first 200 matches and then says "Showing the first 200 matches" in secondary
  text. With none it prints "No matches."
- Below the list or "No matches.", say how many folders couldn't be read, if any. If the search
  stopped after checking 100,000 files and folders, warn that some matches may be missing.
- For extra words, print "Enter one name." followed by the example with a quoted pattern.
- Print pattern errors and both messages below without "Find failed:".
  - Outside a Nest, if `find` can't read the current folder, print "Unable to search this folder: permission denied."
  - If the search starts inside `.git` or `.nido`, print "Unable to search inside `.git` or `.nido`. Choose another folder."

### Find text in files

`nido find --text <text>` searches visible files for literal text, ignoring case. Use `--regex`
for a regular expression and `--match-case` for a case-sensitive text search. A name, pattern,
or `--type` limits which files to search. A page in folder form counts as one item. If its name
matches, search the page's own text. Search nested pages only if their names also match.

- Print files in tree order regardless of `explorer.sortOrder`. Use each file's path as a heading
  in the path style. Leave a blank line between files.
- Under each path, print the matching lines with dim line numbers aligned to the right. Keep line
  numbers in piped output. With color on, bold the matches. For lines over 500 characters, show
  the part around the match and mark each cut with “…”.
- Print control characters from file contents as spaces, except for tabs.
- The search has no overall time limit. Stop after 200 matching lines and say so in a dim note.
  If nothing matches, print "No matches." Follow the results with dim notes about slow regular
  expressions, unreadable folders, or the 100,000-entry limit when applicable.
- After the notes, list unreadable files and files over 2 MB under "Not searched:".
  Print the heading and count in the warning color. Show up to ten paths with reasons, then
  count any remaining files. Skip files that aren't text without a note.

See `apps/cli/src/text-search-messages.ts` for the exact text search messages.

## Tree output

Use the same name-first and parenthesized-type style as `list`.

```text
<dir>  . (Current path) (Directory)
├── <page>  project (Page)
│   ├── <dir>  child (Directory)
│   │   └── <page>  notes.md (Page)
│   └── <file>  report.pdf (File)
└── <file>  README.md (File)
```

Rules:

- Connector guides plus indentation own hierarchy.
- Connector guides are secondary scaffolding and should be dim/faint.
- Unicode-capable output uses `├──`, `└──`, and `│` guides; ASCII/fallback output uses `|--`, `` `-- ``, and `|`.
- Show `. (Current path)` for the traversal root when its normalized path is `.`.
- Show child names, not repeated full paths.
- Keep the type in parentheses.
- Do not show raw `page.md` as a duplicate child of a page-container.
- Do not wreck tree indentation just to line up type columns across different depths.

### Repo-aware trees

When Core marks a directory-backed entry as a Git repo, show that in the type text:

```text
[D]  nido  (Directory · Git repo)
```

Keep repo traversal summaries plain and useful:

```text
24 ignored entries hidden by Git rules.
7 Git repositories shown as roots only. Target a repo directly to expand it.
[!] Tree stopped after 1000 entries. Use --max-entries <n> or --all to expand.
```

Rules:

- Git-ignored entries follow `files.hideGitIgnored`, which shows them by default. A shown one is a
  dimmed leaf placeholder with `Ignored` in the parenthesized type.
- Do not recurse into ignored placeholders.
- Nested Git repo roots stay visible but collapsed unless that repo is the explicit traversal root.
- `.git` stays hidden unless `--show-hidden` reveals it as a dimmed leaf, or `--internal` opts into
  internal traversal.
- Never silently truncate a tree. Print the Core summary when a depth/entry budget or repo boundary changed what was shown.
- Informational summaries are dim. Truncation warnings are yellow, while actionable flags such as `--depth`, `--max-entries`, `--all`, and `--internal` are cyan.
- Keep tree output streaming. Do not buffer the whole tree just to format it. With `--type` the
  whole tree is read first, since whether a folder stays depends on what's under it. The tree then
  keeps the matching items and the folders that lead to them. `--depth` and `--max-entries` still
  count every item read, and the summary lines count only the rows kept.

## Inspect output

`inspect` is the detailed view.

Start with the title for a page in folder form or a Markdown file directly inside a Collection. If
there's no title, use the item's name. Follow the heading with a blank line, then the aligned
properties.

```text
<page> Project

Type:           <page> Page
Path:           project
Parent:         <dir> . (Current path)
Representation: page-container
Page path:      <page> project/page.md
```

Use icons where they add meaning:

- `Type` gets the type icon.
- `Parent` and location-like target paths get the directory icon.
- `Page path` gets the page icon.
- Reference resolution gets success, warning, or unchecked state.
- Errors/conflicts get the warning icon.
- Protected/system state gets the system icon.

Presentation:

- Bold the inspected object name.
- Dim aligned property labels so values carry the visual weight.
- Dim low-priority technical values such as representation strings, schemas, and IDs.

Keep UUIDs, schema names, representation strings, and plain labels textually unchanged; presentation may render low-priority technical values as secondary/dim according to the hierarchy above.

## Read output

```text
nido read <path>
nido read <path> --raw
nido read <path> --lines <range>
nido read --id <id>
```

`nido read --id <id>` prints the item exactly as `read <path>` does. It searches every Nest of the
Home, so it works from any folder. When no item has the ID it says so, and names the path where
the item was last seen if the catalog remembers one.

### With `--lines <range>`

Use `10` for one line or `10-20` for lines 10 through 20. Count from 1 in the file itself,
including a page's properties. This works with `--id`, `--nest`, and items in the trash.
In a terminal, right-align line numbers and leave two spaces before the text. When piped or
redirected, write only the selected lines, exactly as stored, including their line endings.

- For invalid input, show how to enter a number or range. For zero, say "enter 1 or higher".
  For a reversed range, say "put the smaller number first".
- Stop at the last line. If the first requested line is past the end, name the line or range
  and path, then say "that line doesn't exist." or "those lines don't exist."
- For an empty file, a binary file, or a folder without a page, print "`notes.txt` is empty.",
  "`photo.jpg` isn't a text file.", or "The folder `photos` has no page." Other read errors
  use the usual messages.

### Without `--lines`

- Page in an interactive terminal -> render the semantic Page body with Bun's terminal Markdown renderer,
  without Nido frontmatter.
- Page when piped/redirected -> write raw Markdown body so normal shell composition stays predictable.
- Page with invalid Nido metadata -> still write the body, and print the issue as a yellow warning on stderr
  ("Unable to read this page's metadata: its ID isn't valid."). The read succeeds.
- `--raw` -> write raw Markdown body even in an interactive terminal.
- UTF-8 File -> write the file contents exactly; page long interactive output without changing piped output.
- Container -> render its generated-container children using the shared list formatter.
- Reference -> render the normalized reference details using the shared inspect formatter.
- Binary or non-UTF-8 File -> fail clearly instead of emitting raw bytes to the terminal: "Unable to show
  `image.png` as text: it's binary or not valid UTF-8."
- A path that can't be read -> say why, without a "… failed:" label: "Unable to read `x`: it doesn't exist.",
  "… it's outside the Nest or behind a symlink.", "… it's a symlink.", "… it isn't valid UTF-8 text.". A read
  error carries its reason from Core (`ContentReadError.reason`), a path error is worded by its code, and a
  system error by Core's `plainFileErrorReason`, never its raw text. `--id`'s own messages print as they are.
- Long interactive output -> reuse the shared Nido pager and start at the top. Short output prints normally.

Read must call Core rather than adding CLI-specific file detection or parsing. Markdown preview rendering is a
CLI-only presentation concern and should use Bun's built-in renderer instead of adding a Markdown dependency.
Owner-local explicit reads may include sensitive files such as .env; never echo that content into logs or
unrelated diagnostics.

## Fields output

```text
nido fields <path>
nido set <path> <field> <value>...
nido unset <path> <field>
```

They read and change a page's fields through Core (`readPageFieldsAt`, `savePageField`), so agents
keep to each field's type and choices, as the Web app does.

- `fields` prints one line per field: its name, its value or "Empty" in secondary text, and its type
  in secondary parentheses ("(Single choice)"). A field with no type shows its value as written,
  with no type. Each value shows on one line, with line breaks and control characters as spaces.
  A page with none prints "No fields.". What reading found wrong, such as a value that doesn't fit
  its type or frontmatter that can't be read, prints in yellow on stderr. It still exits 0.
- `set` takes what's typed as the field's type: a number, `true` or `false`, a date as `2027-01-15`,
  a date and time as `2027-01-15T14:30`, a date range as `2027-01-15/2027-01-20`, one value for any
  other type, and one value per choice for a multi choice field. A field with no type keeps the kind
  of value it holds: a number, `true` or `false`, a date, or a list of text. A value of another kind
  is refused, so `unset` it first to change the kind. So is a number that would change when saved,
  such as `1.10` or `00601`. A new field is set as text. Spaces around a value, empty values and
  repeated choices are left out. A negative number goes after `--`
  (`nido set plan.md points -- -3`). It prints "Set `status` to Done in `<path>`.", with the value
  as saved and the path as typed. A choice the field doesn't list is added to it first, as the Web
  app adds one, and the line ends "Added Dne to its choices.", so a typo shows. An empty value is
  refused, pointing to `unset`.
- `unset` removes the field's line: "Removed `status` from `<path>`.", or "`status` has no value in
  `<path>`." when it had none, which isn't a failure.
- A refusal prints one red line, "Unable to set `<field>` in `<path>`: <reason>", and exits 1 with
  the page unchanged. If the page changed after the save added a choice to the Collection, the line
  ends with that choice, as for a value that's set. A read-only refusal names each file the save
  would write, from the folder the command runs in: the page, and the Collection's page when a
  choice is added to its field ("`page.md` is read-only."). On a chat, the fields Chats writes
  (`archived`, `created` …) are refused as "`archived` is the chat's own, kept by Chats, not a
  field.", as `fields` doesn't list them.

## Items output

```text
nido items <path> [--view <name>]
```

It lists a Collection's items through Core's `runCollectionView`, as the view named by `--view`
does, or the first: filtered, sorted and grouped. A page with pages inside that isn't a Collection
yet lists as one table, "All", with every field its items have. Its items are the ones the
hidden-file settings show, read for the `cli` client as `list` reads them.

- It starts with "View: All (Table)", with ", grouped by status" for a board or a grouped view, then
  "Other views: Board, Done" in secondary text when there are others, then a blank line.
- Each item is its title, then its path at normal intensity, from the folder the command runs in;
  under it, one indented line per field the view shows and the item has: "status: Done". Values
  print on one line, as in `fields`.
- A grouped view lists each group, every one even when empty, as its name and count ("Done (2)"),
  with its items indented under it. The group of items with no value is "No status", after the
  field's name. "No items." when an ungrouped view keeps none.
- What reading found wrong prints in yellow on stderr: the Collection's own fields and views first,
  such as a filter on a field it doesn't have, then each item's with its path. It still exits 0.
- A view it doesn't have is refused with its views ("Use All, Board, or Done."). When the view is
  there but can't be used, or the frontmatter can't be read, a yellow line says so. A path that
  isn't a page with pages inside is refused with "it isn't a page with pages inside it.". All exit 1.

## Field and view setup output

```text
nido create field <path> <name> <type> [choice]... [--in-progress <status>]... [--done <status>]...
nido create view <path> <name> <layout> [--group <field>] [--sort <field>] [--descending] [--show <field>]...
nido rename field|view <path> <name> <to> [--yes]
nido delete field|view <path> <name> [--yes]
```

Use Core's `changeCollection` for a folder path. Adding the first field or view to a page with child
pages makes it a Collection. If `page.md` lacks a `nido:` block, validate the change before adding
the block and page ID. If the file is read-only or in a Git repository, explain why the block can't
be added.

For a file path, use `changePageField` to edit the page's own fields. The file must already have a
`nido:` block. Only Collections have views.

- `create field` takes the type as Core names it (`single-choice`), then a choice field's choices. A
  status's choices go in To do, beside the ones given with `--in-progress` and `--done`; with none
  it starts with one in each group. It prints "Created the field `points` (Number) in `<path>`.".
- `create view` takes `list`, `table`, `board`, `calendar`, `timeline` or `gallery`, and prints
  "Created the view `Board (2)` (Board) in `<path>`." with the name as saved, since a taken name
  gets " (2)".
  If `--descending` appears without `--sort`, print "`--descending` needs `--sort`." as the reason.
- `rename` prints "Renamed the field `status` to `stage` in `<path>`.", and `delete` "Deleted the
  view `Board` from `<path>`.". When a Collection's field is renamed in or taken from items, the
  line ends "and 2 items".
- A field's rename or removal that rewrites items first counts them. Without `--yes` it's refused
  with the count, "this change affects 2 items. Run the command again with `--yes` to confirm.", and
  writes nothing. If Core rejects the field change, print the reason without asking for
  `--yes`. Read-only items are refused even with `--yes`: "these items are read-only:", then
  one indented line per item, its path from the folder the command runs in.
- An item that still couldn't be rewritten after the change prints in yellow, with its path and why,
  then how to finish: the same rename again, or `nido unset` for a removal, with each argument
  quoted when a shell needs it. It exits 1.
- An item whose frontmatter can't be read may not have the field, so it prints in yellow: "The
  frontmatter in `<path>` couldn't be read. Fix the frontmatter, then run the same command again."
  The change saved, so it exits 0.
- A view's rename or removal then changes the Collection blocks in other pages that list it, as the
  Web app's save does, and the line ends "and in 1 page that shows it" ("and from" for a removal). A
  page that couldn't be written prints in yellow, "still lists the view `Board`", with why and how
  to fix it: "Replace `Board` with `Cards` in the Collection block." It exits 1. When the Nest's
  pages can't be read to check, a yellow line says so, and it exits 0.
- The success verb is bold green, and the type in parentheses is secondary text.
- What the change leaves wrong, such as a value that doesn't fit a field's new type, prints in
  yellow on stderr.
- A refusal prints one red line, "Unable to create the field `<name>` in `<path>`: <reason>", and
  exits 1 with nothing written. A type or layout Nido doesn't have lists the ones it has.

## Create, assess, and convert commands

Use the same vocabulary everywhere.

Good:

```text
<ok> Created: <page> notes (Page)
Page path: <page> notes/page.md
ID: 019...
```

`Created` / `Converted` / `Ready` are success states and should be green, with the primary success word emphasized. IDs and supporting labels remain secondary.

```text
Target: <page> notes.md (Page)
Detected as: Page · Standalone Markdown
Status: <ok> Ready
Compatibility: Compatible with Nido as Page.

Filesystem changes: None (assessment is read-only)
Identity changes: None
Required changes: None
```

Assessment output should use aligned labels and whitespace to separate primary compatibility facts from read-only safety details. Optional follow-up commands get their own small block and are cyan.

```text
Status: <warn> Blocked
Conflict: <warn> target-exists: ...
```

Blocked/conflict output is red. Warning icons remain semantic markers; color distinguishes a blocking state from a recoverable warning.

Do not invent different type labels or icons just because the command is different.

## Help output

Follow [Interface Text](writing-style.md#interface-text) for command and flag descriptions.

Top-level help should stay compact and ordered rather than creating one-item categories. Put setup first because it is the natural entry point, then common navigation/analysis commands, then mutation commands:

```text
Nido — Human & AI Shared Workspace (0.x.x)

Usage:
  nido <command> [...flags] [...args]

Commands:
  setup                        Set up your Nido workspace
  home use <path>              Choose which Nido Home this account uses
  nest adopt [folder]          Make an existing folder a Nest
  nest unregister <name>       Take a Nest off your Home's list

  list [path]                  List content
  tree [path]                  Show content hierarchy
  projects                     List the current Nest's Projects
  pages                        List the current Nest's pages by folder
  find [name]                  Find by name or pattern, or search for text in files
  inspect [path]               Inspect content details
  read <path>                  Read content
  read --id <id>               Read the item with this ID
  assess [path]                Check Nido compatibility
  catalog refresh              Refresh the catalog with changes made in your Nests outside Nido's apps
  history [path]               Show content history
  identify <path>              Give an item a stable ID
  fields <path>                Show a page's fields
  items <path>                 List a Collection's items
  daemon, monitor              Start Nido's background monitor
  web                          Run the API and the Web app here, until Ctrl+C
  settings <action> [...args]  View and change Nido settings

  create <kind> [...args]      Create content
  set <path> <field> <value>   Set a page's field
  unset <path> <field>         Clear a page's field
  convert <target> <type>      Convert existing content
  copy <source> <target>       Copy content safely
  move <source> <target>       Move content safely
  recover [id]                 Finish an interrupted move, copy or undo
  undo <id>                    Undo a change by its ID
  trash <action> [path]        Manage the current Nest's trash
  delete <path>                Delete an item permanently

  <command> --help             Print help for a command
```

- Use one `Commands` section. Blank lines may separate conceptual clusters without adding extra headings.
- Style section headings with emphasis, command names/flags in cyan, and metavariables such as `[path]` / `<type>` as secondary text when color is enabled.
- Help styling must follow the global `--color` policy and never emit ANSI when `auto` decides the terminal does not support it.
- Indent examples consistently.
- Treat `<command> --help` as a discoverable command row instead of a separate "More info" section.

Every command help page should follow the same grammar where applicable:

```text
<short description>

Usage:
  nido tree [path] [...flags]

Arguments:
  [path]  Content path (default: current directory)

Flags:
  ...

Examples:
  nido tree
  nido tree ./notes --depth 3
```

Use `Flags`, not `Options`, in human-facing help.

Shared presentation controls are documented once in top-level help under `Output`:

- `Flags` is for command behavior plus `-h, --help` / other actual command controls.
- Top-level `Output` documents presentation-only switches such as `--icons` and `--color`.
- Do not repeat `Output` in individual command help pages. Repetition makes global/shared presentation controls look command-specific.
- Keep `--icons` and `--color` available to commands where they apply even though they are omitted from subcommand help.
- Do not repeat `(default: auto)` throughout help; `auto` appearing first in the top-level value list is sufficient for the compact help surface.

An unknown command prints one line in red on stderr and exits with code 1, without the help after
it: "Unable to run `nido lst`: there's no such command. Did you mean `nido list`? Run `nido --help`
to see all commands." The suggestion is the closest name `nido --help` lists, `create` kinds
included (`create:page` suggests `nido create page`), or a command typed after an extra word
(`nido content list` suggests `nido list`); fixing the first word wins over a later word that
happens to name a command (`nido lst projects` suggests `nido list`). With no close name (more
than two edits, or more than a third of the word), the "Did you mean" sentence is left out
(`command-suggestion.ts`); so is a name two edits from a four-letter command (`remove` doesn't
suggest `move`). `nido help` prints the same help as `nido --help`, and `nido help <command>` the
same as `nido <command> --help`, with every word of the command (`nido help create page`).

An area typed alone (`nido settings`) prints its help and exits 0. A wrong action of an area or a
service prints one line in red on stderr that lists its actions, and exits with code 1:
"Unable to run `nido settings show`: this action does not exist. Use `list`, `get`, `set`, `unset`,
`validate`, `path` or `schema`." (`cli-commands.md`, "Wrong actions").

## Tests

When CLI presentation changes, cover the actual contract:

- Windows `Folder` vs POSIX `Directory`
- auto detection for Unicode-capable and fallback terminals
- forced `unicode`, `ascii`, and `none`
- Unicode code points are real symbols, not literal `?`
- list alignment and parentheses
- tree indentation and names
- inspect icons and aligned fields
- warning/reference status icons
- invalid `--icons` values fail before routing

Check the whole rendered message with and without color. Include a missing reason, a path containing a colon, one item, several items, and partial completion where applicable. Check that the command suggested is safe to run in that state.

Leave Core tests alone for CLI-only presentation changes. When shared Core wording changes, cover it in the Core tests that own it.

## Bottom line

Keep it readable first. Icons help scanning, but text stays authoritative and ASCII fallback must always work.
