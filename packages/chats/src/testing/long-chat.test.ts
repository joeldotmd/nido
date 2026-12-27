import { expect, test } from "bun:test";
import { longChat } from "./long-chat";

const image = "/v1/nests/nest-1/raw?path=photo.png";

test("the same seed gives the same chat, and another seed another one", () => {
  const chat = longChat({ seed: 7, turns: 100, image });
  expect(longChat({ seed: 7, turns: 100, image })).toEqual(chat);
  expect(longChat({ seed: 8, turns: 100, image })).not.toEqual(chat);
});

test("a chat has a few thousand turns and every kind of content", () => {
  const { transcript, steps } = longChat({ image });
  expect(transcript.turns).toHaveLength(3_000);
  const rows = transcript.turns.flatMap((turn) => turn.rows);
  expect(new Set(rows.map(({ kind }) => kind))).toEqual(
    new Set(["message", "reply-text", "step", "record", "plan", "notice"]),
  );
  const replies = rows.flatMap((row) => (row.kind === "reply-text" ? [row.text] : [])).join("\n");
  for (const content of ["```ts\n", "```diff\n", "| --- |", "### ", "> ", `](${image})`]) {
    expect(replies).toContain(content);
  }
  expect(new Set(steps.map(({ kind }) => kind))).toEqual(
    new Set(["think", "read", "edit", "search", "execute"]),
  );
});
