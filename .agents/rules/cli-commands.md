# CLI Command Names

## Three kinds of command

Ask what the command works on.

- **Content in a Nest** (a file, folder, Page or Project, or a list of them): one word.
  `nido read`, `nido move`, `nido pages`. It takes paths or `--id`, and `--nest`.
- **An area of Nido** (the Home, a Nest, settings, the catalog, the trash, version history): a group, the
  area and then an action. `nido settings set`, `nido catalog refresh`. Typed alone, it prints
  its help and exits 0.
- **A service Nido runs** starts with its name alone. `nido web` and `nido daemon` run here
  until Ctrl+C. Their actions manage the service or its connections, as in `nido daemon status`.
  An app on the same computer starts `nido mcp`, which runs until the app closes the connection.
  `nido mcp list` shows connected apps; `nido mcp set <app> <read|write>` turns changes
  off or on; `nido mcp remove <app>` takes one off the list. In a terminal, typing `write`
  counts as a human's yes. Without a terminal, turning changes on requires `--yes` after
  asking the user; without it, nothing changes. `read`, `list`, and `remove` never ask.
  `read` also declines an open request to make changes.
  No service has a `run` or `start` action.

When an area has a group, every command about it goes there, also the one that takes an
item: `nido home use <path>`.

A change in a Nest, by its ID, is content too: `nido undo <id>` and `nido recover <id>` are one
word each and take `--nest`.

`setup` and `help` are the only commands that are none of these.

The areas and services, with their actions, are `AREAS` and `SERVICES` in
`apps/cli/src/command-shape.ts`. `apps/cli/src/command-shape.test.ts` checks the real command
table against them.

## Names

- Commands, areas, services and actions are one lowercase word each.
- A one-word command is a verb (`read`), or the name of what it prints (`tree`, `pages`).
- An area or a service is a noun. An action doesn't repeat it: `nido settings list`, not
  `nido settings settings`.
- The kind of item is an argument, never part of a name: `nido create page`,
  `nido list --type page`.
- Use the action word another area or service already uses for the same thing (`list`,
  `get`, `set`, `status`, `install`). Use different words for different actions: `delete`
  puts content in the trash; `mcp remove` takes an app off the list without touching files.
  Every action word in use is in `ACTION_WORDS`.
- A flag filters or changes how a command runs. It never picks the action (no `--list`).
- One name per command. A second name is the user's decision (`monitor`, `directory`).

## Wrong actions

If an area or service gets an unknown action, print one line.
"Unable to run `nido <name typed> <action typed>`: this action does not exist. Use <action list>."

## Renaming a command

The old name stops working in the same change. Typing it is refused like any unknown
command, with the new name as the suggestion. Old names are `OLD_NAMES` in
`apps/cli/src/command-shape.ts`.

## MCP tools

Use tool names coding agents already know, such as `read_file` and `list_directory`.
Choose the name independently of the CLI command.
