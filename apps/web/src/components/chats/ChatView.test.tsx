import type { StepDetail, TimelineItem, TurnRecord } from "@nido/chats/contract";
import { ChatView } from "@nido/chats/screens";
import { codeLines } from "@nido/ui/syntax";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@nido/ui/syntax", async (original) => {
  const syntax = await original<typeof import("@nido/ui/syntax")>();
  return { ...syntax, codeLines: vi.fn(syntax.codeLines) };
});

afterEach(cleanup);

const turnId = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, seconds)).toISOString();

const items: TimelineItem[] = [
  { id: `${turnId}:0`, turnId, kind: "message", text: "Check the sign-in code.", sentAt: at(0) },
  {
    id: `${turnId}:1`,
    turnId,
    kind: "step",
    stepKind: "read",
    title: "Read src/a.ts",
    status: "finished",
    startedAt: at(1),
    endedAt: at(2),
  },
  {
    id: `${turnId}:2`,
    turnId,
    kind: "step",
    stepKind: "read",
    title: "Read src/b.ts",
    status: "finished",
    startedAt: at(2),
    endedAt: at(3),
  },
];

function turn(endedAt: string | null): TurnRecord {
  return {
    id: turnId,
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
  };
}

async function loadStep(stepId: string): Promise<StepDetail> {
  return {
    id: stepId,
    turnId,
    kind: "read",
    title: "Read src/a.ts",
    request: JSON.stringify({ file_path: "src/a.ts" }),
    response: "export const a = 1;\n",
    responseCut: null,
    locations: [],
    status: "finished",
    startedAt: at(1),
    endedAt: at(2),
  };
}

/** The chat while the reply runs, or once it has `ended`. */
function Chat({
  ended,
  phone,
  list = items,
}: {
  ended: boolean;
  phone: boolean;
  list?: TimelineItem[];
}) {
  return (
    <ChatView
      items={list}
      working={!ended}
      agentName={() => "Claude Code"}
      turns={[turn(ended ? at(4) : null)]}
      loadStep={loadStep}
      stepLoadError={() => null}
      phone={phone}
    />
  );
}

describe("ChatView", () => {
  it("moves focus to the summary when the focused step folds", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Chat ended={false} phone={false} />);
    const step = screen.getByRole("button", { name: /^Read src\/a\.ts/ });
    await user.click(step);
    expect(step).toHaveFocus();

    rerender(<Chat ended phone={false} />);
    const row = screen.getByRole("button", { name: /^Worked for .+, 2 steps$/ });
    expect(step.isConnected).toBe(false);
    expect(row).toHaveFocus();
  });

  it("moves focus to the summary when a note with a focused link folds", async () => {
    const note: TimelineItem = {
      id: `${turnId}:0.5`,
      turnId,
      kind: "reply-text",
      text: "First I'll read [the notes](https://example.com/notes).",
    };
    const withNote = items.toSpliced(1, 0, note);
    const { rerender } = render(<Chat ended={false} phone={false} list={withNote} />);
    const link = await screen.findByRole("link", { name: "the notes" });
    act(() => link.focus());
    expect(link).toHaveFocus();

    rerender(<Chat ended phone={false} list={withNote} />);
    const row = screen.getByRole("button", { name: /^Worked for .+, 2 steps$/ });
    expect(link.isConnected).toBe(false);
    expect(row).toHaveFocus();
  });

  it.each([
    { where: "under its row", phone: false },
    { where: "in the Summary sheet on a phone", phone: true },
  ])("shows a folded reply's thoughts $where", async ({ phone }) => {
    const user = userEvent.setup();
    const thought: TimelineItem = {
      id: `${turnId}:thinking-1`,
      turnId,
      kind: "thinking",
      text: "The session drops the address.",
      startedAt: at(1),
      endedAt: at(3),
    };
    render(<Chat ended phone={phone} list={items.toSpliced(2, 0, thought)} />);
    expect(screen.queryByRole("button", { name: "Thought, 2 seconds" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Worked for .+, 2 steps$/ }));
    await user.click(await screen.findByRole("button", { name: "Thought, 2 seconds" }));
    expect(await screen.findByText("The session drops the address.")).toBeVisible();
  });

  it("keeps focus outside the reply if it moved there before the reply folded", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <Chat ended={false} phone={false} />
        <button type="button">Elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole("button", { name: /^Read src\/a\.ts/ }));
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));

    rerender(
      <>
        <Chat ended phone={false} />
        <button type="button">Elsewhere</button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
  });

  it("focuses the summary when the phone sheet closes after its step folds", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Chat ended={false} phone />);
    await user.click(screen.getByRole("button", { name: /^Read src\/a\.ts/ }));
    await screen.findByRole("dialog");

    rerender(<Chat ended phone />);
    // Behind the open sheet, the page is hidden from the accessibility tree.
    const row = screen.getByRole("button", { name: /^Worked for .+, 2 steps$/, hidden: true });
    await act(async () => {
      await user.keyboard("{Escape}");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  });

  it.each(["in-reply", "above-message-box", "reply-and-strip"] as const)(
    "colors growing code as streaming while the reply has a to-do list (%s)",
    async (todoListPlacement) => {
      const list: TimelineItem[] = [
        ...items,
        {
          id: `${turnId}:3`,
          turnId,
          kind: "plan",
          entries: [{ text: "Check the code", status: "in-progress" }],
        },
        {
          id: `${turnId}:4`,
          turnId,
          kind: "reply-text",
          text: "```ts\nconst a = 1;\nconst b",
        },
      ];
      vi.mocked(codeLines).mockClear();
      render(
        <ChatView
          items={list}
          working
          agentName={() => "Claude Code"}
          turns={[turn(null)]}
          todoListPlacement={todoListPlacement}
        />,
      );
      await waitFor(() => expect(codeLines).toHaveBeenCalled());
      for (const [, , options] of vi.mocked(codeLines).mock.calls) {
        expect(options).toEqual({ streaming: true });
      }
    },
  );
});
