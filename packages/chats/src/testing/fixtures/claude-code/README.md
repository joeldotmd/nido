# Claude Code's messages, as examples

Example ACP messages in the shapes Claude Code's adapter, `@agentclientprotocol/claude-agent-acp` 0.112.0, sends. They're written manually, not recorded: every ID, path, text, time and title is made up. Tests replay them through the fake agent (`../../fake-agent/replay.ts`) and read their shapes.

File names start with the protocol version: `claude-v1-…` or `claude-v2-…`.

- `*.json`: one request with its answer (`request`, `response`), or the parameters of one permission request from the agent.
- `*.jsonl`: messages in order, one per line: `{"ms", "dir", "msg"}`. `ms` is a made-up time, `dir` is `c2a` (client to agent) or `a2c` (agent to client), and `msg` is the JSON-RPC message.

## What each one is for

| File                                                                                      | Used by                                                                  |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `claude-v1-session-new.json`, `claude-v2-session-new.json`                                | Modes in both versions (`claude-code.test.ts`); version 1 start (replay) |
| `claude-v1-permission-{edit,command,read-outside,write-outside,plan}.json`                | Permission options and answers in version 1 (`claude-code.test.ts`)      |
| `claude-v2-permission-{edit,command,write-outside}.json`                                  | Permission options and answers in version 2 (`claude-code.test.ts`)      |
| `claude-v1-initialize.json`                                                               | Version 1 start (`claude-code.integration.test.ts`)                      |
| `claude-v1-permission-allow-edit.jsonl`, then `claude-v1-permission-reject-command.jsonl` | An edit allowed once, then a command rejected in the same session        |
| `claude-v1-plan-rejected.jsonl`                                                           | Plan mode's model change, and a plan left to the user                    |
| `claude-v2-turns-then-kill.jsonl`                                                         | Version 2 start, the chat's settings, one turn, and a turn cut by a kill |

The `.json` permission requests are the same requests the `.jsonl` turns send, where both exist.

## Keeping them examples

- Never add a recorded message, from a real run or a log. Write the example manually, and keep it small: only the messages a test needs, in the order the adapter sends them.
- Keep what the adapter and Chats agree on as the adapter has it: method names, field names, option IDs (`allow-once`, `allow-with-updates`, `reject`, `exit-plan-*`), mode and config IDs, and the messages Chats sends, which the replay matches exactly.
- Make up everything else: session IDs like `11111111-1111-4111-8111-111111111111`, tool call IDs like `toolu_example_…`, message IDs like `msg_example_…`, paths under `/work/repo`, `/work/outside` and `/home/user`, prompts, replies, times and token counts.
- Keep IDs that point at each other pointing at each other: a tool call and its permission request, a cursor and its message, a request and its answer.
- Leave out what an account or a run adds: names, emails, organizations, plans, model lists from a real account, custom commands, costs, rate limits, quotas and `usage_update` messages.
- Each version 1 `session/prompt` response includes five made-up token counts in `usage`. The integration test checks how the driver reads them.
- Keep turns short. The examples combine tool updates and omit intermediate steps such as reading a file before editing it. For example, the allowed edit includes a diff and file locations together. The plan file write includes locations without a diff. The replay still checks what the client sends, but tests see only the combined updates from the agent.
- On an adapter upgrade, change the examples to the new shapes from the adapter's types and changelog. Tests never start a real Claude Code.
