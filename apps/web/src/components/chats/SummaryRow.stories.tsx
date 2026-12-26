import type { StepDetail, TimelineItem, TurnRecord } from "@nido/chats/contract";
import { ChatView } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { LoadError } from "../nido/LoadError";

const turnId = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 22, 9, 0, seconds)).toISOString();

type StepItem = Extract<TimelineItem, { kind: "step" }>;

/** Step times are offsets in seconds from the start of the turn. */
function step(place: number, change: Partial<StepItem>, from: number, to: number): StepItem {
  return {
    id: `${turnId}:${place}`,
    turnId,
    kind: "step",
    stepKind: "read",
    title: "Read src/auth/login.ts",
    status: "finished",
    startedAt: at(from),
    endedAt: at(to),
    ...change,
  };
}

const note = (place: number, text: string): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "reply-text",
  text,
});

/** A reply with notes between its steps, an allowed edit, a failed test run, and its answer. */
const items: TimelineItem[] = [
  {
    id: `${turnId}:0`,
    turnId,
    kind: "message",
    text: "Fix the redirect after sign-in.",
    sentAt: at(0),
  },
  note(1, "I'll look at the sign-in code first."),
  step(2, { stepKind: "search", title: 'Grep "redirect" in src/auth' }, 1, 2),
  step(3, {}, 2, 3),
  note(4, "The handler always goes home. Let me check the tests."),
  step(5, { stepKind: "execute", title: "bun test tests/login.test.ts", status: "failed" }, 4, 16),
  step(6, { stepKind: "edit", title: "Edit src/auth/login.ts" }, 17, 19),
  {
    id: `${turnId}:6:record`,
    turnId,
    kind: "record",
    answer: "allow-once",
    title: "Edit src/auth/login.ts",
    endedTurn: false,
  },
  step(7, { stepKind: "execute", title: "bun test tests/login.test.ts" }, 20, 31),
  note(
    8,
    "Fixed: after signing in you now go back to the page you came from. The handler redirected to `/` every time; it now reads the `from` address the sign-in page passes along.",
  ),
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
  const item = items.find((each) => each.id === stepId);
  if (!item || item.kind !== "step") throw new Error("No such step.");
  return {
    id: item.id,
    turnId,
    kind: item.stepKind,
    title: item.title,
    request: JSON.stringify({ file_path: "src/auth/login.ts" }),
    response: 'return Response.redirect("/");',
    responseCut: null,
    locations: [],
    status: item.status,
    startedAt: item.startedAt,
    endedAt: item.endedAt,
  };
}

const meta = {
  title: "Chats/SummaryRow",
  tags: ["autodocs"],
  component: ChatView,
  parameters: {
    docs: {
      description: {
        component:
          "When a reply with steps ends, one summary row shows how long it took, how many steps ran, and how many failed, if any. Open the row to see the steps, thoughts, notes, and permission decisions below it on desktop or in the Summary sheet on a phone. The final answer, errors, and any denial that stopped the reply stay visible. Choose “Answer and notes” in Finished replies to keep notes visible and fold each group of steps separately.",
      },
    },
  },
  args: {
    items,
    turns: [turn(at(48))],
    agentName: () => "Claude Code",
    loadStep,
    stepLoadError: (error: unknown, retry: () => void) => (
      <LoadError subject="step" error={error} onRetry={retry} />
    ),
  },
} satisfies Meta<typeof ChatView>;

export default meta;
type Story = StoryObj<typeof meta>;

const answer = /^Fixed: after signing in/;

/**
 * Open the summary to see the five steps, including the failed test run, along with the notes
 * and the “Allowed once” record. The answer stays below the summary.
 */
export const Folded: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("button", { name: "Worked for 48 seconds, 5 steps, 1 failed" });
    await expect(row).toHaveTextContent("Worked for 48s · 5 steps · 1 failed");
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.getByText(answer)).toBeVisible();
    await expect(canvas.queryByText("I'll look at the sign-in code first.")).toBeNull();
    await expect(canvas.queryByText("Searched")).toBeNull();
    await expect(canvas.queryByText("Allowed once:")).toBeNull();

    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const opened = canvasElement.querySelector(
      `#${CSS.escape(row.getAttribute("aria-controls") ?? "")}`,
    );
    if (!(opened instanceof HTMLElement)) throw new Error("The row opens nothing.");
    await expect(within(opened).getByText("I'll look at the sign-in code first.")).toBeVisible();
    await expect(within(opened).getByText("Searched")).toBeVisible();
    await expect(within(opened).getAllByText("Ran")).toHaveLength(2);
    await expect(within(opened).getByRole("img", { name: "Failed" })).toBeVisible();
    await expect(within(opened).getByText("Allowed once:")).toBeVisible();
    // The answer stays outside the collapsible section.
    await expect(within(opened).queryByText(answer)).toBeNull();

    // Step details also open inside the expanded summary.
    await userEvent.click(within(opened).getByRole("button", { name: /^Read/ }));
    await expect(
      await canvas.findByRole("region", { name: "Read src/auth/login.ts" }),
    ).toBeVisible();

    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("Searched")).toBeNull();
  },
};

/** The summary omits the failure count when all steps succeed. */
export const AllDone: Story = {
  args: {
    items: items.map((item) =>
      item.kind === "step" && item.status === "failed" ? { ...item, status: "finished" } : item,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Worked for 48 seconds, 5 steps" }),
    ).toHaveTextContent("Worked for 48s · 5 steps");
  },
};

/** “Answer and notes” keeps notes visible and gives each group of steps its own summary. */
export const AnswerAndNotes: Story = {
  args: { finishedReplies: "answer-and-notes" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("I'll look at the sign-in code first.")).toBeVisible();
    await expect(
      canvas.getByText("The handler always goes home. Let me check the tests."),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "2 steps, 2 seconds" })).toHaveTextContent(
      "2 steps · 2s",
    );
    const tests = canvas.getByRole("button", { name: "3 steps, 27 seconds, 1 failed" });
    await expect(tests).toHaveTextContent("3 steps · 27s · 1 failed");
    await userEvent.click(tests);
    await expect(canvas.getByText("Edited")).toBeVisible();
    await expect(canvas.queryByText("Searched")).toBeNull();
  },
};

/** While the reply runs, its steps show as they come, and nothing folds. */
export const StillRunning: Story = {
  args: { turns: [turn(null)], working: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: /^Worked for/ })).toBeNull();
    await expect(canvas.getByText("Searched")).toBeVisible();
  },
};

/**
 * On a phone, the Summary sheet lists the notes, steps, and permission decision.
 * Closing the sheet returns focus to the summary row.
 */
export const OnPhone: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("button", { name: "Worked for 48 seconds, 5 steps, 1 failed" });
    await expect(row).toHaveAttribute("aria-haspopup", "dialog");
    await expect(row).not.toHaveAttribute("aria-expanded");
    await userEvent.click(row);
    const sheet = await screen.findByRole("dialog");
    await expect(within(sheet).getByText("Summary")).toBeVisible();
    await expect(within(sheet).getByText("I'll look at the sign-in code first.")).toBeVisible();
    await expect(within(sheet).getByText("Searched")).toBeVisible();
    await expect(within(sheet).getByText("Allowed once:")).toBeVisible();
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  },
};
