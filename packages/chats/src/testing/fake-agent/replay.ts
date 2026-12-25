// `bun replay.ts <recording>…` plays files in order without timing. Each file is a `.jsonl` turn
// with `{ms, dir, msg}` lines or a `.json` request and response pair.
//
// Send agent messages (`a2c`) and wait at each client message (`c2a`) for the matching request,
// notification or reply. Compare methods and parameters, ignoring client identity and capabilities
// in `initialize`. Treat all recorded session IDs as the first one. A mismatched request gets an
// error describing the expected message. Exit at the end to simulate the adapter being killed.

import { readFileSync } from "node:fs";
import { z } from "zod";

const MessageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.number(), z.string(), z.null()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});
type Message = z.infer<typeof MessageSchema>;
const RowSchema = z.object({ dir: z.enum(["c2a", "a2c"]), msg: MessageSchema });
type Row = z.infer<typeof RowSchema>;
const ShapeSchema = z.object({ request: MessageSchema, response: MessageSchema });
const ParamsSchema = z.record(z.string(), z.unknown());
const SessionSchema = z.object({ sessionId: z.string() });

function rowsOf(file: string): Row[] {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".jsonl")) {
    return text
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => RowSchema.parse(JSON.parse(line)));
  }
  const { request, response } = ShapeSchema.parse(JSON.parse(text));
  return [
    { dir: "c2a", msg: request },
    { dir: "a2c", msg: response },
  ];
}

const rows = process.argv.slice(2).flatMap(rowsOf);

/** Every recorded session ID, as the first one: a turn may come from another session. */
function sameSession(value: unknown, sessionId: string | undefined): unknown {
  if (sessionId === undefined) return value;
  return JSON.parse(
    JSON.stringify(value, (key, each: unknown) =>
      key === "sessionId" && typeof each === "string" ? sessionId : each,
    ),
  );
}
const firstSession = rows
  .map(({ msg }) => SessionSchema.safeParse(msg.result).data?.sessionId)
  .find((id) => id !== undefined);
const recording = rows.map((row) => ({
  ...row,
  msg: MessageSchema.parse(sameSession(row.msg, firstSession)),
}));

/** What a client request is compared by: its method and parameters, without the client's name. */
function compared(message: Message): string {
  const params = { ...ParamsSchema.safeParse(message.params).data };
  if (message.method === "initialize") {
    for (const key of ["clientInfo", "info", "clientCapabilities", "capabilities"]) {
      delete params[key];
    }
  }
  return JSON.stringify({ method: message.method, params: sameSession(params, firstSession) });
}

function write(message: Message): Promise<void> {
  return new Promise((resolve) =>
    process.stdout.write(`${JSON.stringify(message)}\n`, () => resolve()),
  );
}

let next = 0;
/** The recorded request IDs, mapped to the IDs the client really used. */
const clientIds = new Map<unknown, Message["id"]>();

/** Plays the agent's messages from `next` up to the next client message. */
async function playAgent(): Promise<void> {
  while (next < recording.length && recording[next]!.dir === "a2c") {
    const { msg } = recording[next++]!;
    const answers = msg.method === undefined && clientIds.has(msg.id);
    await write(answers ? { ...msg, id: clientIds.get(msg.id) } : msg);
  }
  if (next === recording.length) process.exit(0);
}

async function onClientMessage(message: Message): Promise<void> {
  const expected = recording[next]?.msg;
  const matches =
    expected !== undefined &&
    (message.method === undefined
      ? expected.method === undefined && expected.id === message.id
      : compared(expected) === compared(message));
  if (matches && message.method === undefined) {
    // The client's answer to the agent's request: it must pick what the recorded client picked.
    const answer = JSON.stringify(message.result ?? message.error);
    if (answer !== JSON.stringify(expected.result ?? expected.error)) {
      process.stderr.write(
        `The replay expected the answer ${JSON.stringify(expected)}, not ${answer}.\n`,
      );
      process.exit(65);
    }
  }
  if (!matches) {
    if (message.method !== undefined && message.id !== undefined) {
      const wanted = expected ? compared(expected) : "the end of the recording";
      await write({
        jsonrpc: "2.0",
        id: message.id,
        error: {
          code: -32602,
          message: `The replay expected ${wanted}, not ${compared(message)}.`,
        },
      });
    }
    return;
  }
  if (message.method !== undefined && message.id !== undefined)
    clientIds.set(expected.id, message.id);
  next++;
  await playAgent();
}

let buffered = "";
let handling = Promise.resolve();
process.stdin.on("data", (chunk: Buffer) => {
  buffered += chunk.toString("utf8");
  let end;
  while ((end = buffered.indexOf("\n")) !== -1) {
    const line = buffered.slice(0, end).trim();
    buffered = buffered.slice(end + 1);
    if (!line) continue;
    const message = MessageSchema.parse(JSON.parse(line));
    handling = handling.then(() => onClientMessage(message));
  }
});
process.stdin.once("end", () => process.exit(0));
await playAgent();
