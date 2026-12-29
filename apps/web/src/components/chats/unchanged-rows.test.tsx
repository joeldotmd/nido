import type { TimelineItem, TurnRecord } from "@nido/chats/contract";
import { ChatView, TurnFooter, type TurnReply } from "@nido/chats/screens";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Track renders by the icons in code blocks, summaries, and footers. */
const drawn = vi.hoisted(() => [] as string[]);

vi.mock("@nido/ui", async (original) => {
  const ui = await original<typeof import("@nido/ui")>();
  return {
    ...ui,
    UiIcon: ({ icon }: { icon: string }) => {
      drawn.push(icon);
      return <svg />;
    },
  };
});

beforeEach(() => {
  // Enable Copy buttons.
  Object.defineProperty(navigator, "clipboard", { value: {}, configurable: true });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 28, 9, 0, seconds)).toISOString();

const turn = (id: string, endedAt: string | null): TurnRecord => ({
  id,
  parent: null,
  agent: "claude-code",
  adapterVersion: null,
  model: null,
  effort: null,
  mode: null,
  status: endedAt === null ? "running" : "finished",
  startedAt: at(0),
  endedAt,
  stopReason: null,
  context: null,
  cost: null,
  checkpointBefore: null,
  checkpointAfter: null,
  files: [],
  agentFiles: [],
  editOf: null,
});

const rows = (turnId: string, text: string): TimelineItem[] => [
  { id: `${turnId}:0`, turnId, kind: "message", text: `Ask ${turnId}`, sentAt: at(0) },
  {
    id: `${turnId}:1`,
    turnId,
    kind: "step",
    stepKind: "read",
    title: "Read answer.ts",
    status: "finished",
    startedAt: at(1),
    endedAt: at(2),
  },
  { id: `${turnId}:2`, turnId, kind: "reply-text", text },
];

it("updates the streaming reply without redrawing Copy or summary icons", async () => {
  const finished = [...rows("a", "```ts\nfirst();\n```"), ...rows("b", "```ts\nsecond();\n```")];
  const running = rows("c", "Writing").filter(({ kind }) => kind !== "step");
  const turns = [turn("a", at(9)), turn("b", at(9)), turn("c", null)];
  const chat = (text: string) => (
    <ChatView
      items={[...finished, ...running.with(-1, { ...running.at(-1)!, text } as TimelineItem)]}
      working
      agentName={() => "Claude Code"}
      loadStep={() => Promise.reject(new Error("Not used"))}
      turns={turns}
      turnFooter={({ turn: { status, stopReason }, text: whole }: TurnReply) => (
        <TurnFooter
          text={whole}
          status={status}
          stopReason={stopReason}
          agentName="Claude Code"
          onRetry={undefined}
        />
      )}
    />
  );
  const { rerender } = render(chat("Writing"));
  // Each finished reply has Copy buttons on its code block and footer.
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Copy/ })).toHaveLength(4));
  expect(drawn).toContain("ui.action.copy");
  expect(drawn).toContain("ui.chats.step.open");

  drawn.length = 0;
  rerender(chat("Writing more"));
  expect(screen.getByText("Writing more")).toBeInTheDocument();
  expect(drawn).toEqual([]);

  // The summary should still open after skipping a render.
  act(() => screen.getAllByRole("button", { name: /^Worked for/ })[1]!.click());
  expect(screen.getAllByText("answer.ts")).toHaveLength(1);
});
