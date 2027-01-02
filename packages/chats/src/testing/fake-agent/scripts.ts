// What the fake agent does in each turn, as data. The runner (`run.ts`) plays a script's steps in
// order, and the version 1 and version 2 agents (`v1.ts`, `v2.ts`) put each step on the wire in
// their version's shape. The shapes, titles, option IDs and texts follow what Claude Code's adapter
// (`@agentclientprotocol/claude-agent-acp` 0.112.0) sends.

/** A tool call: one step row in a chat. */
export type FakeTool = {
  /** The tool's name, as Claude Code's adapter sends it: `Read`, `Edit`, `Bash`. */
  name: string;
  kind: "read" | "edit" | "execute" | "switch_mode";
  title: string;
  rawInput: Record<string, unknown>;
  /** The file it touches, if any. */
  path?: string;
  /** An edit's text before and after, sent as a diff. */
  diff?: { oldText: string; newText: string };
  /** Text the step shows, such as a plan. */
  text?: string;
  /** What the step answers when it completes. */
  output: string;
};

/** An entry of the agent's to-do list, as Claude Code sends it from its to-do tool. */
export type FakeTodo = { text: string; status: "pending" | "in_progress" | "completed" };

export type ScriptStep =
  /** Reply text, sent in chunks of one message. */
  | { type: "say"; chunks: readonly string[] }
  /** Thinking text, sent as one chunk. */
  | { type: "think"; text: string }
  /** The chat's title. */
  | { type: "title"; title: string }
  /** A tool call that runs and completes without asking. */
  | { type: "step"; tool: FakeTool }
  /**
   * A tool call that asks first. Allowed once, it completes. Denied or cancelled, it fails and
   * the turn goes on, as Claude Code's does.
   */
  | { type: "ask"; tool: FakeTool }
  /**
   * Reads the file the prompt links, asking first, as Claude Code does for a file outside its
   * folder, then replies with the file's first line. A prompt that links no file skips it.
   */
  | { type: "read-link" }
  /** Writes these files in the chat's folder, by their path in it. */
  | { type: "write"; files: Readonly<Record<string, string>> }
  /** Lists each prompt part by type, with the MIME type and byte count for each image. */
  | { type: "say-parts" }
  /** A question with two or more choices. The reply names the choice. */
  | { type: "question"; message: string; header: string; choices: readonly string[] }
  /** A plan's entries, then Claude Code's "Approve Plan" request. Rejected, the turn ends. */
  | { type: "plan"; entries: readonly string[] }
  /** The agent's to-do list, sent whole each time an entry changes. */
  | { type: "todo"; entries: readonly FakeTodo[] }
  /** Simulates a mode change that the agent initiates without a client request. */
  | { type: "mode"; mode: string }
  /** Waits this long, unless the turn is cancelled first. */
  | { type: "wait"; ms: number }
  /**
   * A command that runs this long. A cancel leaves it running and its step never ends, as Codex's
   * command does. Version 2 lists it in the idle state's `background`.
   */
  | { type: "command"; tool: FakeTool; ms: number }
  /** Waits forever, even after a cancel. */
  | { type: "hang" }
  /** The turn fails with this message. */
  | { type: "fail"; message: string; code?: number }
  /** The agent ends the turn as cancelled, though the client didn't cancel it. */
  | { type: "cancel" }
  /** The program writes this to stderr and exits with code 1, mid-turn. */
  | { type: "crash"; stderr: string };

const readAnswer: FakeTool = {
  name: "Read",
  kind: "read",
  title: "Read answer.ts",
  rawInput: { file_path: "answer.ts" },
  path: "answer.ts",
  output: "export const answer = 41;\n",
};

const editAnswer: FakeTool = {
  name: "Edit",
  kind: "edit",
  title: "Edit answer.ts",
  rawInput: {
    file_path: "answer.ts",
    old_string: "export const answer = 41;",
    new_string: "export const answer = 42;",
    replace_all: false,
  },
  path: "answer.ts",
  diff: { oldText: "export const answer = 41;", newText: "export const answer = 42;" },
  output: "The file answer.ts has been updated successfully.",
};

const editEnv: FakeTool = {
  name: "Edit",
  kind: "edit",
  title: "Edit .env",
  rawInput: {
    file_path: ".env",
    old_string: "PORT=3000",
    new_string: "PORT=4000",
    replace_all: false,
  },
  path: ".env",
  diff: { oldText: "PORT=3000", newText: "PORT=4000" },
  output: "The file .env has been updated successfully.",
};

const writeOutside: FakeTool = {
  name: "Write",
  kind: "edit",
  title: "Write ../notes.txt",
  rawInput: { file_path: "../notes.txt", content: "hello" },
  path: "../notes.txt",
  diff: { oldText: "", newText: "hello" },
  output: "File created successfully at: ../notes.txt",
};

const runTests: FakeTool = {
  name: "Bash",
  kind: "execute",
  title: "bun test",
  rawInput: { command: "bun test", description: "Run the tests" },
  output: "1 pass\n0 fail\n",
};

const startServer: FakeTool = {
  name: "Bash",
  kind: "execute",
  title: "bun run dev",
  rawInput: { command: "bun run dev", description: "Start the dev server" },
  output: "Listening on http://localhost:3000\n",
};

/** Every script, by the name the program takes as its argument. */
/** A to-do list of seven steps, the first `done` of them completed and the next one in progress. */
const todoAt = (done: number): ScriptStep => ({
  type: "todo",
  entries: [
    "Read answer.ts",
    "Find every caller of answer",
    "Change 41 to 42 in answer.ts",
    "Run the tests",
    "Add a test for the new answer",
    "Run the tests again",
    "Sum up the change",
  ].map((text, place) => ({
    text,
    status: place < done ? "completed" : place === done ? "in_progress" : "pending",
  })),
});

export const fakeAgentScripts = {
  /** A titled turn with a thought and a reply in three chunks. */
  reply: [
    { type: "title", title: "Pong reply test" },
    { type: "think", text: "The user wants one word back." },
    { type: "say", chunks: ["po", "n", "g"] },
  ],
  /** A read, a command and a reply. */
  steps: [
    { type: "step", tool: readAnswer },
    { type: "step", tool: runTests },
    { type: "say", chunks: ["The tests pass."] },
  ],
  /** Time a full reply with 20 consecutive reads in a long chat. */
  "many-steps": [
    ...Array.from({ length: 20 }, (): ScriptStep => ({ type: "step", tool: readAnswer })),
    { type: "say", chunks: ["All 20 steps are done."] },
  ],
  /** When the reply ends, all ten notes fold into one summary row above the short answer. */
  notes: [
    ...Array.from({ length: 10 }, (_, index): ScriptStep[] => [
      {
        type: "say",
        chunks: [`Note ${index + 1}. `, "I read the file and ran its tests. ".repeat(7)],
      },
      { type: "step", tool: index % 2 === 0 ? readAnswer : runTests },
    ]).flat(),
    { type: "say", chunks: ["All ten notes are done."] },
  ],
  /** The chat loads the newest 50 rows, leaving the first 11 of this 61-row reply unloaded. */
  "many-notes": [
    ...Array.from({ length: 30 }, (_, index): ScriptStep[] => [
      { type: "say", chunks: [`Long note ${index + 1}.`] },
      { type: "step", tool: readAnswer },
    ]).flat(),
    { type: "say", chunks: ["All 30 notes are done."] },
  ],
  /**
   * A read, then an edit of `.env` that asks first, then a reply. The file is sensitive, so Chats
   * always shows the request.
   */
  permission: [
    { type: "step", tool: readAnswer },
    { type: "ask", tool: editEnv },
    { type: "say", chunks: ["done"] },
  ],
  /** The agent changes its own mode, then replies. */
  "own-mode": [
    { type: "mode", mode: "acceptEdits" },
    { type: "say", chunks: ["I edit without asking now."] },
  ],
  /** The agent switches to a risky mode on its own, without approval. */
  "own-risky-mode": [
    { type: "mode", mode: "bypassPermissions" },
    { type: "say", chunks: ["I run everything without asking now."] },
  ],
  /** An edit inside the folder that asks first, which Chats allows by rule, then a reply. */
  "folder-edit": [
    { type: "ask", tool: editAnswer },
    { type: "say", chunks: ["done"] },
  ],
  /** A new file outside the folder that asks first, then a reply. */
  "write-outside": [
    { type: "ask", tool: writeOutside },
    { type: "say", chunks: ["done"] },
  ],
  /** Reads the linked transcript first, when the prompt links one. */
  "hand-off": [{ type: "read-link" }],
  /** Lists the parts of the prompt. */
  parts: [{ type: "say-parts" }],
  /** A question with two choices. */
  question: [
    {
      type: "question",
      message: "Which color do you prefer?",
      header: "Color",
      choices: ["Red", "Blue"],
    },
  ],
  /** A plan to approve, then the edit it names. */
  plan: [
    { type: "plan", entries: ["Read answer.ts", "Change 41 to 42 in answer.ts"] },
    { type: "step", tool: editAnswer },
    { type: "say", chunks: ["done"] },
  ],
  /** A to-do list of seven steps, ticked off as it reads and runs the tests, all done at the end. */
  todo: [
    todoAt(0),
    { type: "step", tool: readAnswer },
    todoAt(1),
    todoAt(2),
    todoAt(3),
    { type: "step", tool: runTests },
    todoAt(7),
    { type: "say", chunks: ["All seven steps are done."] },
  ],
  /** Pause at step four for 1m so tests can stop the reply before it finishes. */
  "todo-slow": [
    todoAt(0),
    { type: "step", tool: readAnswer },
    todoAt(1),
    todoAt(2),
    todoAt(3),
    { type: "say", chunks: ["Running the tests now."] },
    { type: "wait", ms: 60_000 },
    todoAt(7),
  ],
  /** A reply that starts, then a turn that fails. */
  error: [
    { type: "say", chunks: ["Let me check"] },
    { type: "fail", message: "The agent is busy. Try again later." },
  ],
  /**
   * A turn that fails before any reply as Claude Code's does when its sign-in ran out: its adapter
   * sends ACP's bare auth error, without Claude Code's own words.
   */
  "sign-in-error": [{ type: "fail", code: -32000, message: "Authentication required" }],
  /** A turn that works for a minute unless it's cancelled. */
  slow: [
    { type: "say", chunks: ["Working on it"] },
    { type: "wait", ms: 60_000 },
    { type: "say", chunks: [", done."] },
  ],
  /**
   * A reply of a few sentences that comes a few words at a time, with pauses, so there's time to
   * stop it. The demo plays it after each message sent.
   */
  long: [
    { type: "say", chunks: ["This is ", "the demo's ", "recorded reply. "] },
    { type: "wait", ms: 200 },
    {
      type: "say",
      chunks: ["It comes in ", "a few words ", "at a time, ", "as an agent's reply does, "],
    },
    { type: "wait", ms: 200 },
    { type: "say", chunks: ["so there's time ", "to stop it ", "before it ends. "] },
    { type: "wait", ms: 200 },
    {
      type: "say",
      chunks: ["Every message ", "you send ", "in the demo ", "gets this ", "same reply."],
    },
  ],
  /** Stream text for about 3s to measure how smoothly the chat displays it. */
  stream: Array.from({ length: 100 }, (_, index): ScriptStep[] => [
    {
      type: "say",
      chunks: [
        `Part ${index + 1} of **this reply** `,
        index % 10 === 9 ? "ends here.\n\n" : "goes on. ",
      ],
    },
    { type: "wait", ms: 30 },
  ]).flat(),
  /**
   * A reply in Markdown, cut mid-syntax as a stream cuts it: headings, lists, a quote, a wide
   * table, a code block, a line and a paragraph in Arabic.
   */
  markdown: [
    {
      type: "say",
      chunks: [
        "# Sign-in redirect fi",
        "xed\n\nAfter signing in, people now land on **the page they ",
        "asked for**.\n\n## What changed\n\n- `safeNext` reads the `next` address and checks it.\n- A link to another site is ",
        "ignored.\n\n### How to try it\n\n1. Sign out.\n2. Open `/orders` and sign in again.\n\n> A redirect to another site is never followed.\n\n",
        "| Route | Before | After | Test |\n| --- | --- | --- | --- |\n| `/sign-in?next=/orders` | Home page | Orders | Passes |\n| `/sign-in?next=/cart` | Home ",
        "page | Cart | Passes |\n| `/sign-in?next=/account/settings?tab=email` | Home page | Email settings | Passes |\n| `/sign-in?next=//evil.example` | Home page | Home page | Passes |\n\n",
        '```ts\nexport function safeNext(next: string | null): string {\n  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";\n',
        "  return next;\n}\n```\n\n---\n\n",
        "تم الإصلاح. جميع الاختبارات ناجحة، ومنها ثلاثة اختبارات جديدة.",
      ],
    },
  ],
  /** A reply with links to items, for a chat in the sample Home's software project, and to a site. */
  links: [
    {
      type: "say",
      chunks: [
        "I moved the launch to May in the [Roadmap](planning/road",
        "map.md#upcoming-milestones) and noted why in [Decisions](/projects/software-project/product/decisions).\n\n",
        "The timer now reads its limit from [timer.ts](src/timer.ts:3). The old [notes](planning/old-notes.md) are gone.\n\n",
        "The [release guide](https://example.com/guide) lists the next steps.",
      ],
    },
  ],
  /**
   * Writes two pages, one in its own folder, and a code file. Links to the first alone on a line
   * and to the second in a sentence.
   */
  "write-pages": [
    {
      type: "write",
      files: {
        "planning/launch-plan/page.md": "---\ntitle: Launch plan\n---\n\nWe launch in May.\n",
        "planning/milestones.md": "# Milestones\n\n- Beta\n- Launch\n",
        "src/countdown.ts": "// The timer\n\nconst LIMIT = 30;\n",
      },
    },
    {
      type: "say",
      chunks: [
        "The launch plan is ready:\n\n[Launch plan](planning/launch",
        "-plan)\n\nEach step is in [Milestones](planning/milestones.md), and the timer stops after 30 minutes.",
      ],
    },
  ],
  /**
   * A reply with code in three blocks, each cut mid-line as a stream cuts it: TypeScript, a shell
   * command and plain text.
   */
  code: [
    {
      type: "say",
      chunks: [
        "Sessions now expire after 30 minutes without a request.\n\n```ts\n",
        "const IDLE_LIMIT_MS = 30 * 60 * 1000; // 30 minutes\n\nexport function isExpired(lastSeen: Date, now = new Date()): boolean {\n  return now.getTime() - last",
        'Seen.getTime() > IDLE_LIMIT_MS;\n}\n\nexport const sessionCookie = {\n  name: "sid",\n  httpOnly: true,\n  sameSite: "lax" as const,\n};\n```\n\n',
        'Run the tests again:\n\n```bash\nbun test src/auth --timeout 5000 | tee "$HOME/test',
        '.log" # keeps a copy\n```\n\nThe last lines should read:\n\n```text\n12 pass\n0 fail\nRan 12 tests across 3 files. [412.00ms]\n```',
      ],
    },
  ],
  /**
   * A reply with code in languages the editor's grammars don't cover, each block cut mid-line as a
   * stream cuts it: a Prisma schema, a Vue component and a Liquid template.
   */
  "other-code": [
    {
      type: "say",
      chunks: [
        "Orders now keep who placed them.\n\n```prisma\nmodel Order {\n  id        Int      @id @default(autoincrement())\n  createdAt DateTime @def",
        'ault(now())\n  user      User     @relation(fields: [userId], references: [id])\n  userId    Int // who placed it\n}\n```\n\nThe order page shows it:\n\n```vue\n<template>\n  <p v-if="order.user" class="placed-by">Placed by {{ order.us',
        'er.name }}</p>\n</template>\n\n<script setup lang="ts">\ndefineProps<{ order: { user?: { name: string } } }>();\n</script>\n```\n\nAnd the email:\n\n```liquid\n{% if order.user %}\n  Placed by {{ order.user.name | escape }}',
        ' on {{ order.created_at | date: "%B %d" }}\n{% endif %}\n```',
      ],
    },
  ],
  /** A command that a cancel leaves running. */
  "left-running": [
    { type: "command", tool: startServer, ms: 60_000 },
    { type: "say", chunks: ["The server stopped."] },
  ],
  /** A reply that starts, then a turn that never ends, even when cancelled. */
  stuck: [
    { type: "todo", entries: [{ text: "Take your time", status: "in_progress" }] },
    { type: "say", chunks: ["Working on it"] },
    { type: "hang" },
  ],
  /** A turn that never sends anything and never ends, even when cancelled. */
  silent: [{ type: "hang" }],
  /**
   * A reply that the agent ends as cancelled by itself, as Claude Code's adapter does when the
   * system stops it.
   */
  cancelled: [{ type: "say", chunks: ["Starting"] }, { type: "cancel" }],
  /** A reply that starts, then a program that dies. */
  crash: [
    { type: "say", chunks: ["Starting"] },
    { type: "crash", stderr: "fake agent: crashed mid-turn" },
  ],
} as const satisfies Record<string, readonly ScriptStep[]>;

export type FakeAgentScript = keyof typeof fakeAgentScripts;

export function isFakeAgentScript(name: string): name is FakeAgentScript {
  return Object.hasOwn(fakeAgentScripts, name);
}

/** What each turn plays: the same steps every time, or steps chosen by the prompt's text. */
export type TurnSteps = readonly ScriptStep[] | ((prompt: string) => readonly ScriptStep[]);

/** The steps a turn with `prompt` plays. */
export function stepsFor(steps: TurnSteps, prompt: string): readonly ScriptStep[] {
  return typeof steps === "function" ? steps(prompt) : steps;
}

/**
 * How the fake agent can refuse every new session, as Claude Code's adapter does when Claude Code
 * can't start. `sign-in`: ACP's bare auth error. `startup-failure`: an internal error that says why,
 * as the adapter words a CLI that refused to start. `plain-error`: a plain `Error`, which the
 * protocol library sends as "Internal error" alone, with the text only in its data. `quit`: the
 * program exits instead of answering.
 */
export const newSessionRefusals = ["sign-in", "startup-failure", "plain-error", "quit"] as const;
export type NewSessionRefusal = (typeof newSessionRefusals)[number];

export function isNewSessionRefusal(value: string): value is NewSessionRefusal {
  return newSessionRefusals.some((refusal) => refusal === value);
}

/** Why the `startup-failure` refusal says Claude Code didn't start, in the adapter's words. */
export const startupFailureMessage =
  "Invalid proxy URL in HTTPS_PROXY. Fix or unset HTTPS_PROXY and restart Claude Code.";

/** The error for `refusal`, made with the protocol version's own `RequestError`. */
export function newSessionRefusal(
  refusal: NewSessionRefusal,
  errors: { authRequired(): Error; internalError(data: unknown, message: string): Error },
): Error {
  if (refusal === "quit") process.exit(1);
  if (refusal === "sign-in") return errors.authRequired();
  if (refusal === "startup-failure") {
    return errors.internalError({ startupFailureReason: "proxy_invalid" }, startupFailureMessage);
  }
  return new Error("The agent's program is missing.");
}
