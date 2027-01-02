import { describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { turn, turnId } from "../index/test-transcripts";
import type { MessageFile } from "../../contract";
import type { Transcript, TranscriptTurn } from "./format";
import { expandHome, transcriptFolder, transcriptPath } from "./place";
import {
  indexedTranscript,
  readTranscript,
  readTranscriptInPieces,
  transcriptRows,
  TranscriptReadError,
} from "./read";
import { TranscriptFile } from "./transcript-file";
import { longChat } from "../../testing/long-chat";
import { transcriptText } from "./write";
import { IndexedTranscriptSchema } from "../index/records";

const head: Transcript["head"] = {
  id: "CONV-6f1c0a9be4d27c3a5b8e9f10",
  title: 'Fix the "login" redirect: a loop',
  folder: "~/code/shop-web",
  createdAt: "2026-12-01T14:02:11Z",
  archived: false,
};

const finished: TranscriptTurn = {
  record: turn(1, { model: "Opus 5.5", mode: "default", editOf: null }),
  agentName: "Claude Code",
  rows: [
    { kind: "message", text: "Why does the login redirect loop?" },
    { kind: "reply-text", text: "I'll read the redirect code first.\n\n- a list in the reply" },
    { kind: "step", title: "Read `src/login.ts`" },
    { kind: "record", answer: "allow-once", title: "run `bun test`", endedTurn: false },
    { kind: "step", title: "Ran `bun test tests/login.test.ts` · 12s" },
    { kind: "step", title: "Edited `src/login.ts` (+4 −1)" },
    { kind: "event", text: "Files changed outside the chat" },
    { kind: "reply-text", text: "The loop comes from the cookie check." },
  ],
};

const second: TranscriptTurn = {
  record: turn(2, {
    agent: "codex",
    adapterVersion: null,
    model: "odd --> model",
    effort: null,
    status: "stopped",
    stopReason: "cancelled",
    context: null,
    cost: null,
    files: [],
    editOf: turnId(1),
  }),
  agentName: "Codex",
  rows: [
    { kind: "message", text: "Try again" },
    { kind: "record", answer: "deny", title: "edit `.env`", endedTurn: true },
  ],
};

const failed: TranscriptTurn = {
  record: turn(3, { status: "failed", stopReason: null, context: null, cost: null, files: [] }),
  agentName: "Claude Code",
  rows: [
    { kind: "message", text: "Hi" },
    {
      kind: "notice",
      tone: "error",
      text: "Failed to authenticate: OAuth session expired and could not be refreshed",
    },
  ],
};

const transcript: Transcript = {
  head: { ...head, archived: true },
  turns: [finished, second, failed],
};

/** Puts a `nido:` block on top of the frontmatter, as Core's writer does. */
const withNidoBlock = (text: string) =>
  text.replace(
    "---\n",
    "---\nnido:\n  schema: nido.page.v1\n  id: 01a1f775-1bb9-7115-bdc5-781648b990a1\n",
  );

describe("the transcript's format", () => {
  test("reads back what it wrote, with Core's `nido:` block on top", () => {
    const text = withNidoBlock(transcriptText(transcript));
    expect(readTranscript(text)).toEqual(transcript);
    expect(IndexedTranscriptSchema.parse(indexedTranscript(readTranscript(text)))).toBeTruthy();
  });

  const folder = "sources/conversations/nido-chats/2026/CONV-6f1c0a9be4d27c3a5b8e9f10";
  const withFiles = (text: string, files: MessageFile[]): Transcript => ({
    head,
    turns: [{ ...finished, rows: [{ kind: "message", text, files }, ...finished.rows.slice(1)] }],
  });

  test.each(["What is in these?", ""])("reads back a message's files, with the text %p", (text) => {
    const names = ["photo (2).png", "a [b](c) \\ `d` *e*_f_ <g> & #h?.txt", "100% 写真.webp"];
    const message = withFiles(text, [
      ...names.map((name) => ({
        name,
        kind: "file" as const,
        size: 3,
        path: `${folder}/attachments/${name}`,
      })),
      { name: "[gone](x).txt", kind: "file", size: 4, path: null },
      {
        name: "moved.pdf",
        kind: "pdf",
        size: 5,
        path: "projects/moved.pdf",
        dimensions: { width: 595, height: 842 },
      },
    ]);
    const written = transcriptText(message);
    expect(written).toContain("- [photo (2).png](attachments/photo%20%282%29.png)");
    expect(readTranscript(withNidoBlock(written))).toEqual(message);
  });

  test("a file's link leads to its path, also once the link is rewritten, never out of the Nest", () => {
    const file = {
      name: "a.png",
      kind: "png" as const,
      size: 3,
      path: `${folder}/attachments/a.png`,
    };
    const written = transcriptText(withFiles("", [file]));
    const pathFor = (link: string) => {
      const row = readTranscript(written.replace("(attachments/a.png)", `(${link})`)).turns[0]
        ?.rows[0];
      return row?.kind === "message" ? row.files?.[0]?.path : undefined;
    };
    expect(pathFor("<../../../../../my files/a.png>")).toBe("my files/a.png");
    expect(pathFor("../../../../../../a.png")).toBeNull();
    expect(pathFor("..%5C..%5C..%5C..%5C..%5C..%5Csecret.txt")).toBeNull();
    expect(pathFor("https://example.com/a.png")).toBeNull();
    expect(() => readTranscript(written.replace("- [a.png](attachments/a.png)\n", ""))).toThrow(
      TranscriptReadError,
    );
  });

  test("writes the markers as HTML comments, with the steps as a list", () => {
    const text = transcriptText({ head, turns: [finished] });
    expect(text).toContain(
      [
        "## User",
        `<!-- nido:turn id=${turnId(1)} parent=none at=2026-12-01T14:01:00Z -->`,
        "",
        "Why does the login redirect loop?",
        "",
        "## Claude Code",
        `<!-- nido:reply turn=${turnId(1)} agent=claude-code adapter=0.112.0 model="Opus 5.5" effort=high mode=default -->`,
      ].join("\n"),
    );
    expect(text).toContain("<!-- nido:steps -->\n- Read `src/login.ts`\n\n");
    expect(text).toContain(
      "<!-- nido:record answer=allow-once -->\n- Allowed once: run `bun test`",
    );
    expect(text).toContain(
      `<!-- nido:end turn=${turnId(1)} status=finished at=2026-12-01T14:01:30Z stop=end_turn`,
    );
  });

  test("keeps a retry with no message of its own, and refuses any other turn without one", () => {
    const retried: TranscriptTurn = {
      record: turn(4, { retryOf: turnId(3) }),
      agentName: "Claude Code",
      rows: [{ kind: "reply-text", text: "Hello" }],
    };
    const text = transcriptText({ head, turns: [failed, retried] });
    expect(text).toContain(`retry-of=${turnId(3)} -->\n\n## Claude Code`);
    expect(readTranscript(text).turns).toEqual([failed, retried]);
    expect(() => readTranscript(text.replace(` retry-of=${turnId(3)}`, ""))).toThrow(
      "A turn has no message.",
    );
    expect(() => transcriptText({ head, turns: [{ ...retried, record: turn(4, {}) }] })).toThrow(
      "doesn't start with a message",
    );
  });

  test("keeps why a reply failed as a notice under its marker, before the end marker", () => {
    const text = transcriptText({ head, turns: [failed] });
    expect(text).toContain(
      [
        "<!-- nido:notice tone=error -->",
        "Failed to authenticate: OAuth session expired and could not be refreshed",
        "",
        `<!-- nido:end turn=${turnId(3)} status=failed`,
      ].join("\n"),
    );
    expect(readTranscript(text).turns[0]?.rows).toEqual(failed.rows);
  });

  test("keeps the agent's to-do list as a checklist, with the step in progress in its marker", () => {
    const rows: TranscriptTurn["rows"] = [
      { kind: "message", text: "Fix the redirect" },
      {
        kind: "plan",
        entries: [
          { text: "Read `src/login.ts`", status: "completed" },
          { text: "Fix the cookie check", status: "in-progress" },
          { text: "Run the tests", status: "pending" },
        ],
      },
      { kind: "step", title: "Read `src/login.ts`" },
    ];
    const text = transcriptText({ head, turns: [{ ...failed, rows }] });
    expect(text).toContain(
      [
        "<!-- nido:plan doing=[2] -->",
        "- [x] Read `src/login.ts`",
        "- [ ] Fix the cookie check",
        "- [ ] Run the tests",
        "",
        "<!-- nido:steps -->",
      ].join("\n"),
    );
    expect(readTranscript(text).turns[0]?.rows).toEqual(rows);
  });

  test("preserves Unicode line and paragraph separators in to-do entries", () => {
    const rows: TranscriptTurn["rows"] = [
      { kind: "message", text: "Fix the redirect" },
      {
        kind: "plan",
        entries: [
          { text: "Run the\u2028tests", status: "completed" },
          { text: "Sum\u2029up", status: "pending" },
        ],
      },
    ];
    const text = transcriptText({ head, turns: [{ ...failed, rows }] });
    expect(readTranscript(text).turns[0]?.rows).toEqual(rows);
  });

  test("keeps `-->` in a value from ending its marker", () => {
    const text = transcriptText(transcript);
    expect(text).toContain('model="odd --\\u003e model"');
    expect(readTranscript(text).turns[1]?.record.model).toBe("odd --> model");
  });

  test("a message holding a whole pasted transcript survives", () => {
    const pasted = [
      transcriptText(transcript),
      "<!-- \\nido:turn id=already-escaped -->",
      "  <!--nido:end turn=x -->",
      "---",
      "## User",
    ].join("\n");
    const chat: Transcript = {
      head,
      turns: [
        {
          ...finished,
          rows: [
            { kind: "message", text: pasted },
            { kind: "reply-text", text: `Here it is back:\n\n${pasted}` },
            { kind: "event", text: "<!-- nido:end turn=x -->" },
          ],
        },
      ],
    };
    const read = readTranscript(transcriptText(chat));
    expect(read).toEqual(chat);
    expect(read.turns).toHaveLength(1);
  });

  test("reads back what cut off a turn, and opens one whose cause it doesn't know", () => {
    const record = {
      ...finished.record,
      status: "interrupted" as const,
      stopReason: null,
      interruption: "agent-stopped" as const,
    };
    const text = transcriptText({ head, turns: [{ ...finished, record }] });
    expect(readTranscript(text).turns[0]?.record).toEqual(record);
    const newer = readTranscript(text.replace("agent-stopped", "power-lost")).turns[0]?.record;
    expect(newer).toEqual({ ...record, interruption: undefined });
  });

  test("a turn with no end marker reads as interrupted", () => {
    const running: TranscriptTurn = {
      ...finished,
      record: { ...finished.record, status: "running", endedAt: null, stopReason: null },
    };
    const text = transcriptText({ head, turns: [running] });
    expect(text).not.toContain("nido:end");
    const [read] = readTranscript(text).turns;
    expect(read?.record).toEqual({
      ...finished.record,
      status: "interrupted",
      endedAt: null,
      stopReason: null,
      context: null,
      cost: null,
      files: [],
    });
    expect(read?.rows).toEqual(finished.rows);
  });

  test("the reader rebuilds the same row IDs from the turn's ID and each row's place", () => {
    const read = readTranscript(transcriptText(transcript));
    expect(read.turns.map(transcriptRows)).toEqual(transcript.turns.map(transcriptRows));
    const [, retried] = read.turns;
    if (!retried) throw new Error("The second turn is missing.");
    expect(transcriptRows(retried)).toEqual([
      { id: `${turnId(2)}:0`, turnId: turnId(2), kind: "message" },
      { id: `${turnId(2)}:1`, turnId: turnId(2), kind: "record" },
    ]);
  });

  test("skips a field set on the chat that it can't read, and reads the rest", () => {
    const text = transcriptText(transcript);
    for (const field of [
      "Due date: 2027-01-15",
      "café: 3",
      "a.b: 1",
      '"quoted key": x',
      "tags:\n- web\n- ios",
      'status: "Done" # note',
      'note: "One\n  two"',
      'note: "a \\q"',
      "? place\n: Lisbon",
      "start: &d 2027-01-15\ndue: *d",
      "# A comment\nstatus: Done",
    ]) {
      const withField = text.replace(/\n---\n/u, `\n${field}\n---\n`);
      expect(withField).not.toBe(text);
      expect(readTranscript(withField)).toEqual(readTranscript(text));
    }
  });

  test("still refuses its own field when it can't read it", () => {
    const text = transcriptText(transcript);
    expect(() => readTranscript(text.replace(/\ntitle: .*\n/u, '\ntitle: "unclosed\n'))).toThrow(
      TranscriptReadError,
    );
    expect(() => readTranscript(text.replace(/\n---\n/u, '\narchived: "tru\n---\n'))).toThrow(
      TranscriptReadError,
    );
  });

  test("refuses a file that isn't a transcript, or a marker out of place", () => {
    const text = transcriptText(transcript);
    expect(() => readTranscript("# A Page\n")).toThrow(TranscriptReadError);
    expect(() => readTranscript(text.replace("nido.chat-transcript.v1", "nido.page.v1"))).toThrow(
      TranscriptReadError,
    );
    expect(() => readTranscript(`${text}\n<!-- nido:steps -->\n- Read \`a.ts\`\n`)).toThrow(
      "comes after its turn's end",
    );
    expect(() =>
      readTranscript(
        text.replace(`<!-- nido:reply turn=${turnId(2)}`, `<!-- nido:reply turn=${turnId(1)}`),
      ),
    ).toThrow("names another turn");
  });
});

test("other work runs between the pieces of a long transcript", async () => {
  const { transcript } = longChat({ turns: 40, image: "/photo.png" });
  // Each look at the clock is 10 ms later, so every turn is a piece on any machine.
  let time = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => (time += 10));
  let reading = true;
  let otherWork = 0;
  const work = () => {
    if (!reading) return;
    otherWork += 1;
    setImmediate(work);
  };
  setImmediate(work);
  try {
    expect(await readTranscriptInPieces(transcriptText(transcript))).toEqual(transcript);
  } finally {
    reading = false;
    clock.mockRestore();
  }
  expect(otherWork).toBeGreaterThanOrEqual(39);
});

describe("where the transcript goes", () => {
  test("in the year the chat started, in UTC", () => {
    expect(transcriptPath(head.id, "2027-01-01T00:30:00Z")).toBe(
      `sources/conversations/nido-chats/2027/${head.id}/transcript.md`,
    );
  });

  test("`folder:` is the item address inside a Nest, else a `~` path", async () => {
    const host = {
      itemAddress: async (path: string) =>
        path === "/home/sam/nest/code" ? "nido.local/n/nest-01/d/code-02" : null,
    };
    expect(await transcriptFolder(host, "/home/sam/nest/code", "/home/sam")).toBe(
      "nido.local/n/nest-01/d/code-02",
    );
    expect(await transcriptFolder(host, "/home/sam/code/shop-web", "/home/sam")).toBe(
      "~/code/shop-web",
    );
    expect(await transcriptFolder(host, "/home/sam/..notes", "/home/sam")).toBe("~/..notes");
    expect(await transcriptFolder(host, "/home/sam", "/home/sam")).toBe("~");
    expect(await transcriptFolder(host, "/srv/app", "/home/sam")).toBe("/srv/app");
  });

  test("a `~` path starts at the home folder", () => {
    expect(expandHome("~/code/shop-web", "/home/sam")).toBe(join("/home/sam", "code/shop-web"));
    expect(expandHome("~", "/home/sam")).toBe("/home/sam");
    expect(expandHome("/srv/app", "/home/sam")).toBe("/srv/app");
    expect(expandHome("~sam/app", "/home/sam")).toBe("~sam/app");
  });
});

describe("TranscriptFile", () => {
  const writer = (start: Transcript = { head, turns: [] }) => {
    const writes: { nestId: string; path: string; text: string }[] = [];
    const host = {
      nestFolder: async () => "/no-nest",
      writeTranscript: async (nestId: string, path: string, text: string) => {
        writes.push({ nestId, path, text });
        return { id: "01a1f775-1bb9-7115-bdc5-781648b990a1", created: writes.length === 1 };
      },
    };
    return { writes, file: new TranscriptFile(host, "nest-1", start) };
  };
  const running = { ...finished.record, status: "running" as const, endedAt: null };

  test("writes when the message is sent, at the end of each step and when the turn ends", async () => {
    const { writes, file } = writer();
    await file.begin({ record: running, agentName: "Claude Code", message: "Why?" });
    await file.step(running.id, [
      { kind: "reply-text", text: "I'll read " },
      { kind: "reply-text", text: "the code." },
      { kind: "step", title: "Read `src/login.ts`" },
    ]);
    await file.step(running.id, [
      { kind: "reply-text", text: "\n\n" },
      { kind: "step", title: "Ran tests" },
    ]);
    await file.end(
      running.id,
      {
        status: "finished",
        endedAt: "2026-12-01T14:01:30Z",
        stopReason: "end_turn",
        context: null,
        cost: null,
        files: [],
      },
      [{ kind: "reply-text", text: "Done." }],
    );

    expect(writes).toHaveLength(4);
    expect(new Set(writes.map(({ nestId, path }) => `${nestId} ${path}`))).toEqual(
      new Set([`nest-1 sources/conversations/nido-chats/2026/${head.id}/transcript.md`]),
    );
    expect(readTranscript(writes[0]?.text ?? "").turns[0]?.record.status).toBe("interrupted");
    const last = readTranscript(writes.at(-1)?.text ?? "");
    expect(last).toEqual(file.transcript);
    expect(last.turns[0]?.rows).toEqual([
      { kind: "message", text: "Why?" },
      { kind: "reply-text", text: "I'll read the code." },
      { kind: "step", title: "Read `src/login.ts`" },
      { kind: "step", title: "Ran tests" },
      { kind: "reply-text", text: "Done." },
    ]);
  });

  test("writes the full transcript before, during, and after a retry", async () => {
    // A turn can still be marked as running if the service stopped mid-reply.
    const { status, endedAt, stopReason, context, cost, files } = finished.record;
    const open = { ...second.record, status: "running" as const, endedAt: null, stopReason: null };
    const { writes, file } = writer({ head, turns: [finished, { ...second, record: open }] });
    const same = (count: number) => {
      expect(writes).toHaveLength(count);
      expect(writes.at(-1)?.text).toBe(transcriptText(file.transcript));
    };
    await file.step(open.id, [
      { kind: "plan", entries: [{ text: "Read the code", status: "in-progress" }] },
      { kind: "step", title: "Read `a.ts`" },
    ]);
    same(1);
    file.plan(open.id, [{ text: "Read the code", status: "completed" }]);
    await file.step(open.id, [{ kind: "step", title: "Ran tests" }]);
    same(2);
    expect(writes.at(-1)?.text).toContain("- [x] Read the code");
    const end = { status, endedAt, stopReason, context, cost, files };
    await file.end(open.id, { ...end, status: "failed" }, [{ kind: "reply-text", text: "No." }]);
    same(3);
    const retry = { ...running, id: turnId(4), parent: open.parent, retryOf: open.id };
    await file.begin({ record: retry, agentName: "Codex", message: null });
    same(4);
    await file.step(retry.id, [{ kind: "step", title: "Read `b.ts`" }]);
    same(5);
    await file.end(retry.id, end);
    same(6);
    await file.begin({ record: { ...running, id: turnId(5) }, agentName: "Codex", message: "Go" });
    same(7);
  });

  test("reuses Markdown for earlier turns", async () => {
    const ended = structuredClone(finished);
    const { writes, file } = writer({ head, turns: [ended] });
    await file.begin({ record: { ...running, id: turnId(4) }, agentName: "Codex", message: "Go" });
    const before = writes[0]?.text ?? "";
    // If the writer rebuilds this shared turn, the next write will include the new row.
    ended.rows.push({ kind: "reply-text", text: "Built again" });
    await file.step(turnId(4), [{ kind: "step", title: "Read `a.ts`" }]);
    expect(writes[1]?.text).toStartWith(before.trimEnd());
    expect(writes[1]?.text).not.toContain("Built again");
  });

  test("includes the step from a failed write in the next full transcript", async () => {
    const texts: string[] = [];
    const host = {
      nestFolder: async () => "/no-nest",
      writeTranscript: async (_nestId: string, _path: string, text: string) => {
        texts.push(text);
        if (texts.length === 2) throw new Error("The disk is full.");
        return { id: "01a1f775-1bb9-7115-bdc5-781648b990a1", created: false };
      },
    };
    const file = new TranscriptFile(host, "nest-1", { head, turns: [finished] });
    const id = turnId(4);
    await file.begin({ record: { ...running, id }, agentName: "Codex", message: "Go" });
    const failing = file.step(id, [{ kind: "step", title: "Read `a.ts`" }]);
    await expect(failing).rejects.toThrow("The disk is full.");
    await file.step(id, [{ kind: "step", title: "Read `b.ts`" }]);
    expect(texts.at(-1)).toBe(transcriptText(file.transcript));
    expect(texts.at(-1)).toContain("Read `a.ts`");
  });

  test("groups steps that finish during a write into the next write", async () => {
    const texts: string[] = [];
    const answers: PromiseWithResolvers<void>[] = [];
    const host = {
      nestFolder: async () => "/no-nest",
      writeTranscript: async (_nestId: string, _path: string, text: string) => {
        texts.push(text);
        const answer = Promise.withResolvers<void>();
        answers.push(answer);
        await answer.promise;
        return { id: "01a1f775-1bb9-7115-bdc5-781648b990a1", created: false };
      },
    };
    const file = new TranscriptFile(host, "nest-1", { head, turns: [finished] });
    const id = turnId(4);
    const begun = file.begin({ record: { ...running, id }, agentName: "Codex", message: "Go" });
    await Bun.sleep(0);
    const steps = Array.from({ length: 20 }, (_, step) =>
      file.step(id, [{ kind: "step", title: `Step ${step}` }]),
    );
    let saved = false;
    void Promise.all(steps).then(
      () => (saved = true),
      () => {},
    );
    await Bun.sleep(0);
    expect(texts).toHaveLength(1);

    answers[0]?.resolve();
    await begun;
    await Bun.sleep(0);
    // All twenty steps must wait for the second write to finish.
    expect(texts).toHaveLength(2);
    expect(texts[1]).toBe(transcriptText(file.transcript));
    expect(saved).toBe(false);
    // The second write already has its text, so this step needs a third.
    const last = file.step(id, [{ kind: "step", title: "Last step" }]);
    expect(texts[1]).not.toContain("Last step");

    answers[1]?.reject(new Error("The disk is full."));
    const results = await Promise.allSettled(steps);
    expect(results.every(({ status }) => status === "rejected")).toBe(true);
    await Bun.sleep(0);
    answers[2]?.resolve();
    await last;
    expect(texts).toHaveLength(3);
    expect(texts[2]).toBe(transcriptText(file.transcript));
  });

  test("followFiles resolves without waiting for a write when the chat has no attachments", async () => {
    const answer = Promise.withResolvers<void>();
    const host = {
      nestFolder: async () => "/no-nest",
      writeTranscript: async () => {
        await answer.promise;
        return { id: "01a1f775-1bb9-7115-bdc5-781648b990a1", created: false };
      },
    };
    const file = new TranscriptFile(host, "nest-1", { head, turns: [finished] });
    const record = { ...running, id: turnId(4) };
    const begun = file.begin({ record, agentName: "Codex", message: "Go" });
    let checked = false;
    void file.followFiles().then(() => (checked = true));
    await Bun.sleep(0);
    expect(checked).toBe(true);
    answer.resolve();
    await begun;
  });

  test("gives a copy that later writes don't change, and shares the turns that ended", async () => {
    const { file } = writer();
    await file.begin({ record: running, agentName: "Claude Code", message: "Why?" });
    await file.step(running.id, [{ kind: "reply-text", text: "Because" }]);
    const early = file.transcript;
    const before = structuredClone(early);
    await file.step(running.id, [{ kind: "reply-text", text: " of this." }]);
    await file.end(running.id, { ...finished.record, status: "finished" }, []);
    await file.begin({
      record: { ...running, id: "0193a3f0-7c4e-7a10-8000-00000000abcd" },
      agentName: "Claude Code",
      message: "Go on",
    });
    expect(early).toEqual(before);
    // Each getter call shares the finished turn and copies the active one.
    expect(file.transcript.turns[0]).toBe(file.transcript.turns[0]!);
    expect(file.transcript.turns[1]).not.toBe(file.transcript.turns[1]!);
  });

  test("leaves out text of only spaces, as the reader does, so row IDs match", async () => {
    const { writes, file } = writer();
    await file.begin({ record: running, agentName: "Claude Code", message: "Why?" });
    await file.step(running.id, [{ kind: "step", title: "Read `a.ts`" }]);
    await file.step(running.id, [
      { kind: "reply-text", text: " \t " },
      { kind: "step", title: "Read `b.ts`" },
    ]);
    const read = readTranscript(writes.at(-1)?.text ?? "");
    expect(read.turns.map(transcriptRows)).toEqual(file.transcript.turns.map(transcriptRows));
    expect(read.turns[0]?.rows.map(({ kind }) => kind)).toEqual(["message", "step", "step"]);
  });

  test("refuses a turn with no agent name or no message, so every file reads back", async () => {
    const { writes, file } = writer();
    await expect(
      file.begin({ record: running, agentName: " \n ", message: "Why?" }),
    ).rejects.toThrow("agent's name");
    await expect(
      file.begin({ record: running, agentName: "Codex", message: "  " }),
    ).rejects.toThrow("needs a message");
    expect(writes).toHaveLength(0);
  });

  test("refuses a step or an end for a turn that isn't running", async () => {
    const { writes, file } = writer();
    await expect(file.step(running.id, [])).rejects.toThrow("isn't the running turn");
    await file.begin({ record: running, agentName: "Claude Code", message: "Why?" });
    await expect(
      file.begin({ record: running, agentName: "Claude Code", message: "Again" }),
    ).rejects.toThrow("hasn't ended");
    await expect(
      file.end(running.id, {
        status: "running",
        endedAt: null,
        stopReason: null,
        context: null,
        cost: null,
        files: [],
      }),
    ).rejects.toThrow("can't end as running");
    expect(writes).toHaveLength(1);
  });
});
