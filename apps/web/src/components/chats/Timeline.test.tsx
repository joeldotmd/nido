import type { TimelineItem, TurnRecord } from "@nido/chats/contract";
import {
  ChatView,
  MessageBubble,
  type TimelineHandle,
  type TurnReply,
  WaitingMessages,
} from "@nido/chats/screens";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, seconds)).toISOString();

function turn(id: string, change: Partial<TurnRecord> = {}): TurnRecord {
  return {
    id,
    parent: null,
    agent: "claude-code",
    adapterVersion: null,
    model: null,
    effort: null,
    mode: null,
    status: "finished",
    startedAt: at(0),
    endedAt: at(9),
    stopReason: "end_turn",
    context: null,
    cost: null,
    checkpointBefore: null,
    checkpointAfter: null,
    files: [],
    agentFiles: [],
    editOf: null,
    ...change,
  };
}

const message = (turnId: string, text: string): TimelineItem => ({
  id: `${turnId}:0`,
  turnId,
  kind: "message",
  text,
  sentAt: at(0),
});
const reply = (turnId: string, place: number, text: string): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "reply-text",
  text,
});
const step = (turnId: string, place: number): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "step",
  stepKind: "read",
  title: `Read ${turnId}.ts`,
  status: "finished",
  startedAt: at(1),
  endedAt: at(2),
});

const items = [
  message("A", "Check the sign-in code."),
  reply("A", 1, "First the *notes*."),
  step("A", 2),
  reply("A", 3, "All good."),
  message("B", "Thanks"),
  reply("B", 1, "You're welcome."),
];

function draw(props: Partial<ComponentProps<typeof ChatView>>) {
  return render(
    <ChatView
      items={items}
      agentName={() => "Claude Code"}
      turns={[turn("A"), turn("B")]}
      loadStep={() => new Promise(() => {})}
      {...props}
    />,
  );
}

const inOrder = (first: Element, second: Element) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("the slot after a turn", () => {
  const footer = ({ turn: { id, status, stopReason }, text, last }: TurnReply) => (
    <pre data-testid={id}>{JSON.stringify({ text, status, stopReason, last })}</pre>
  );
  const given = (id: string): unknown => JSON.parse(screen.getByTestId(id).textContent ?? "");

  it("comes after the turn's last row and gets the reply as written", async () => {
    draw({ turnFooter: footer });
    expect(inOrder(await screen.findByText("All good."), screen.getByTestId("A"))).toBe(true);
    expect(inOrder(screen.getByTestId("A"), screen.getByText("Thanks"))).toBe(true);
    expect(inOrder(await screen.findByText("You're welcome."), screen.getByTestId("B"))).toBe(true);
    expect(given("A")).toEqual({
      text: "First the *notes*.\n\nAll good.",
      status: "finished",
      stopReason: "end_turn",
      last: false,
    });
    expect(given("B")).toMatchObject({ text: "You're welcome.", last: true });
  });

  it("says when a reply's first rows aren't loaded", () => {
    const complete = ({ turn: { id }, complete: whole }: TurnReply) => (
      <p data-testid={id}>{String(whole)}</p>
    );
    const { unmount } = draw({ items: items.slice(2), hasMore: true, turnFooter: complete });
    expect(screen.getByTestId("A")).toHaveTextContent("false");
    expect(screen.getByTestId("B")).toHaveTextContent("true");
    unmount();
    draw({ hasMore: true, turnFooter: complete });
    expect(screen.getByTestId("A")).toHaveTextContent("true");
  });

  it("stays outside the fold when the turn ends with steps", () => {
    draw({
      items: [message("A", "Check"), step("A", 1)],
      turns: [turn("A", { status: "stopped", stopReason: "cancelled" })],
      turnFooter: footer,
    });
    const summary = screen.getByRole("button", { name: /^Worked for/ });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(inOrder(summary, screen.getByTestId("A"))).toBe(true);
    expect(summary.parentElement).not.toContainElement(screen.getByTestId("A"));
    expect(given("A")).toMatchObject({ text: "", status: "stopped", stopReason: "cancelled" });
  });

  it("comes after a to-do list that ends the turn", () => {
    draw({
      items: [
        message("A", "Check"),
        step("A", 1),
        reply("A", 2, "All good."),
        {
          id: "A:3",
          turnId: "A",
          kind: "plan",
          entries: [{ text: "Read the code", status: "completed" }],
        },
        message("B", "Thanks"),
      ],
      turnFooter: footer,
    });
    const list = screen.getByText("Read the code");
    expect(inOrder(list, screen.getByTestId("A"))).toBe(true);
    expect(inOrder(screen.getByTestId("A"), screen.getByText("Thanks"))).toBe(true);
    expect(given("A")).toMatchObject({ text: "All good." });
  });

  it("shows for a turn with no rows, after the turn before it", () => {
    draw({ turns: [turn("A"), turn("B"), turn("C", { status: "failed" })], turnFooter: footer });
    expect(inOrder(screen.getByTestId("B"), screen.getByTestId("C"))).toBe(true);
    expect(given("B")).toMatchObject({ last: false });
    expect(given("C")).toEqual({ text: "", status: "failed", stopReason: "end_turn", last: true });
  });

  it("separates the steps of two turns with no message between them", () => {
    const thought: TimelineItem = {
      id: "A:1",
      turnId: "A",
      kind: "thinking",
      text: "Checking",
      startedAt: at(1),
      endedAt: at(2),
    };
    draw({
      items: [message("A", "Check"), thought, step("B", 0)],
      turns: [turn("A", { status: "stopped" }), turn("B", { status: "running", endedAt: null })],
      working: true,
      turnFooter: footer,
    });
    expect(inOrder(screen.getByRole("button", { name: /^Thought/ }), screen.getByTestId("A"))).toBe(
      true,
    );
    expect(
      inOrder(screen.getByTestId("A"), screen.getByRole("button", { name: /^Read B\.ts/ })),
    ).toBe(true);
  });
});

it("marks only waiting messages and status lines below the reply", () => {
  const { container } = draw({
    items: [message("A", "Check"), reply("A", 1, "Looking")],
    turns: [turn("A", { status: "running", endedAt: null })],
    working: true,
    status: { words: "Writing", since: null },
    end: (
      <WaitingMessages
        messages={[{ key: "key-B", turnId: "B", text: "Also this", cut: false }]}
        onUndo={() => {}}
        onSendNow={() => {}}
        loadText={async () => "Also this"}
      />
    ),
  });
  const marked = [...container.querySelectorAll("[data-below-reply]")];
  expect(marked.map(({ textContent }) => textContent)).toEqual([
    "Writing",
    "Writing",
    "Also thisWaiting·Undo·Send now",
  ]);
  // readRow follows previous siblings to find the last row of the reply.
  const column = screen.getByText("Check").parentElement;
  expect(marked.map(({ parentElement }) => parentElement)).toEqual([column, column, column]);
});

it("draws the end slot after the status line, in the same column", () => {
  draw({
    working: true,
    status: { words: "Running tests", since: at(1) },
    end: <p>Waiting message</p>,
  });
  const end = screen.getByText("Waiting message");
  const line = screen.getByText("Running tests", { selector: "[dir=auto]" });
  expect(inOrder(line, end)).toBe(true);
  expect(end.parentElement).toBe(screen.getByText("Thanks").parentElement);
});

describe("showing one row", () => {
  it.each([
    { where: "on desktop", phone: false },
    { where: "on a phone, without the sheet", phone: true },
  ])("opens the fold, scrolls to the row and colors it $where", async ({ phone }) => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const user = userEvent.setup();
    const ref = createRef<TimelineHandle>();
    const { container } = draw({ ref, phone });
    expect(screen.queryByText("notes")).toBeNull();

    act(() => ref.current?.showRow("A:1", { colored: true }));
    const row = container.querySelector('[data-row-id="A:1"]');
    expect(row).toContainElement(await screen.findByText("notes"));
    expect(row?.className).toContain("--status-warning");
    expect(row).toHaveAttribute("aria-current", "true");
    expect(scrolled.mock.contexts).toEqual([row]);
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => ref.current?.clearColor());
    expect(row?.className).not.toContain("--status-warning");
    expect(row).not.toHaveAttribute("aria-current");

    // The reader can still close the fold.
    await user.click(screen.getByRole("button", { name: /^Worked for/ }));
    expect(screen.queryByText("notes")).toBeNull();
  });

  it("opens the fold and leaves the scrolling to the caller", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const ref = createRef<TimelineHandle>();
    draw({ ref });
    act(() => ref.current?.showRow("A:1", { scroll: false }));
    expect(await screen.findByText("notes")).toBeInTheDocument();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("colors several rows and marks only the one shown", () => {
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const ref = createRef<TimelineHandle>();
    const { container } = draw({ ref });
    act(() => ref.current?.colorRows(["A:0", "B:0", "B:1"]));
    act(() => ref.current?.showRow("B:0", { colored: true }));
    const colored = () =>
      [...container.querySelectorAll("[data-row-id]")]
        .filter((row) => row.className.includes("--status-warning"))
        .map((row) => row.getAttribute("data-row-id"));
    expect(colored()).toEqual(["A:0", "B:0", "B:1"]);
    expect(container.querySelectorAll("[aria-current]")).toHaveLength(1);
    expect(screen.getByText("Thanks")).toHaveAttribute("aria-current", "true");
    act(() => ref.current?.clearColor());
    expect(colored()).toEqual([]);
  });

  it("scrolls to a message again without coloring it", () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const ref = createRef<TimelineHandle>();
    draw({ ref });
    act(() => ref.current?.showRow("B:0"));
    act(() => ref.current?.showRow("B:0"));
    const bubble = screen.getByText("Thanks");
    expect(scrolled.mock.contexts).toEqual([bubble, bubble]);
    expect(bubble).toHaveClass("bg-muted");
  });
});

it("keeps a bubble's own look with the caller's class", () => {
  render(<MessageBubble text="Waiting" className="outline-ring" tabIndex={0} />);
  expect(screen.getByText("Waiting")).toHaveClass("outline-ring", "bg-muted", "ml-auto");
});
