import type { StepDetail, TimelineItem } from "@nido/chats/contract";
import { ChatView } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { ApiError } from "@/api/api-client";
import { LoadError } from "../nido/LoadError";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

/** A step of the made-up turn `T`, `seconds` long, at `place`. */
function step(place: number, change: Partial<StepItem>, seconds = 0): StepItem {
  const startedAt = new Date(Date.UTC(2026, 11, 20, 9, 0, place * 10));
  return {
    id: `T:${place}`,
    turnId: "T",
    kind: "step",
    stepKind: "read",
    title: "Read src/auth/login.ts",
    status: "finished",
    startedAt: startedAt.toISOString(),
    endedAt: new Date(startedAt.getTime() + seconds * 1000).toISOString(),
    ...change,
  };
}

const testOutput = `bun test v1.4.2 (744846f84)

tests/login.test.ts:
 8 | test("goes back to the page you came from", async () => {
 9 |   const page = await signIn("/orders/42");
10 |   expect(page.url).toBe("/orders/42");
                          ^
error: expect(received).toBe(expected)

Expected: "/orders/42"
Received: "/"

(fail) goes back to the page you came from [12.00ms]

 11 pass
 1 fail
Ran 12 tests across 3 files. [412.00ms]
`;

const loginTs = [
  'import { session } from "./session";',
  "",
  "export async function finishSignIn(request: Request) {",
  "  await session.start(request);",
  '  return Response.redirect("/");',
  "}",
]
  .map((line, index) => `${String(index + 1).padStart(6)}\t${line}`)
  .join("\n");

/** A reply with a search, a read, a failed command, a long log and one still running. */
const items: TimelineItem[] = [
  {
    id: "T:0",
    turnId: "T",
    kind: "message",
    text: "Fix the redirect after sign-in.",
    sentAt: "2026-12-20T09:00:00.000Z",
  },
  { id: "T:1", turnId: "T", kind: "reply-text", text: "I'll look at the sign-in code first." },
  step(2, { stepKind: "search", title: 'Grep "redirect" in src/auth' }, 1),
  step(3, {}),
  step(4, { stepKind: "execute", title: "bun test tests/login.test.ts", status: "failed" }, 12),
  step(5, { stepKind: "execute", title: "cat logs/build.log" }, 2),
  { id: "T:6", turnId: "T", kind: "reply-text", text: "The handler always goes home." },
];

/** Sample responses from the steps route. */
const details: Record<string, Omit<StepDetail, "id" | "turnId" | "startedAt" | "endedAt">> = {
  "T:2": {
    kind: "search",
    title: 'Grep "redirect" in src/auth',
    request: JSON.stringify({ pattern: "redirect", path: "src/auth", "-i": true }),
    response: 'src/auth/login.ts:5:  return Response.redirect("/");\n',
    responseCut: null,
    locations: [],
    status: "finished",
  },
  "T:3": {
    kind: "read",
    title: "Read src/auth/login.ts",
    request: JSON.stringify({ file_path: "/home/sam/code/shop-web/src/auth/login.ts" }),
    response: loginTs,
    responseCut: null,
    locations: [],
    status: "finished",
  },
  "T:4": {
    kind: "execute",
    title: "bun test tests/login.test.ts",
    request: JSON.stringify({
      command: "bun test tests/login.test.ts",
      description: "Run the login tests",
    }),
    response: testOutput,
    responseCut: null,
    locations: [],
    status: "failed",
  },
  "T:5": {
    kind: "execute",
    title: "cat logs/build.log",
    request: JSON.stringify({ command: "cat logs/build.log", description: "Show the build log" }),
    // The first 1 MB of a 3.2 MB log.
    response: "[build] compiled src/auth/login.ts\n".repeat(30_000).slice(0, 1_048_576),
    responseCut: { bytes: 3_355_443 },
    locations: [],
    status: "finished",
  },
};

/** Return step details without a network delay. */
async function loadStep(stepId: string): Promise<StepDetail> {
  const item = items.find((each) => each.id === stepId);
  const detail = details[stepId];
  if (!item || item.kind !== "step" || !detail)
    throw new ApiError("not-found", 404, null, "No such step.");
  return {
    ...detail,
    id: item.id,
    turnId: "T",
    startedAt: item.startedAt,
    endedAt: item.endedAt,
  };
}

const stepLoadError = (error: unknown, retry: () => void) => (
  <LoadError subject="step" error={error} onRetry={retry} />
);

const meta = {
  title: "Chats/StepDetail",
  tags: ["autodocs"],
  component: ChatView,
  parameters: {
    docs: {
      description: {
        component:
          "Open a finished step to see the request and response. On desktop, one border surrounds the gray step header and the details below it. Commands appear with their output on the chat background. You can scroll through long output and keep several steps open. On phones, Back takes you from the details sheet to Summary, which lists steps and notes. Failed steps stay closed until you open them. A size notice follows truncated output. If the details fail to load, choose Try again.",
      },
    },
  },
  args: {
    items,
    agentName: () => "Claude Code",
    loadStep,
    stepLoadError,
  },
} satisfies Meta<typeof ChatView>;

export default meta;
type Story = StoryObj<typeof meta>;

const rowButton = (canvas: ReturnType<typeof within>, detail: string) => {
  const button = canvas.getByText(detail, { selector: "span" }).closest("button");
  if (button === null) throw new Error(`The step "${detail}" doesn't open.`);
  return button;
};

/**
 * A read, opened: its request with the file's path, and the file as the agent read it, in a block
 * that scrolls inside itself. Clicking the row again closes it.
 */
export const OpenARead: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = rowButton(canvas, "src/auth/login.ts");
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const block = await canvas.findByRole("region", { name: "Read src/auth/login.ts" });
    await expect(row).toHaveAttribute("aria-controls", block.id);
    // The row and details share a parent and meet without a gap.
    await expect(block.parentElement).toBe(row.parentElement);
    await expect(block.getBoundingClientRect().top).toBe(row.getBoundingClientRect().bottom);
    await waitFor(() => expect(within(block).getByText("File path")).toBeVisible());
    await expect(
      within(block).getByText("/home/sam/code/shop-web/src/auth/login.ts"),
    ).toBeVisible();
    await expect(within(block).getByRole("heading", { name: "Response" })).toBeVisible();
    await expect(block.getBoundingClientRect().height).toBe(168);
    await expect(block.scrollHeight).toBeGreaterThan(block.clientHeight);
    await userEvent.click(row);
    await expect(canvas.queryByRole("region", { name: "Read src/auth/login.ts" })).toBeNull();
  },
};

/** A search's inputs in plain words, "Pattern" and "Path", and Grep's flag "-i" as it was sent. */
export const OpenASearch: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, '"redirect" in src/auth'));
    const block = await canvas.findByRole("region", { name: 'Searched "redirect" in src/auth' });
    await waitFor(() => expect(within(block).getByText("Pattern")).toBeVisible());
    await expect(within(block).getByText("Path")).toBeVisible();
    await expect(within(block).getByText("-i")).toBeVisible();
    await expect(within(block).getByText("true")).toBeVisible();
  },
};

/**
 * A failed command stays closed, with its cross, until it's clicked; then it shows as a terminal
 * does: "$ bun test tests/login.test.ts" and its output.
 */
export const OpenAFailedCommand: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("region")).toBeNull();
    await expect(canvas.getByRole("img", { name: "Failed" })).toBeVisible();
    await userEvent.click(rowButton(canvas, "bun test tests/login.test.ts"));
    const block = await canvas.findByRole("region", { name: "Ran bun test tests/login.test.ts" });
    await waitFor(() =>
      expect(block.textContent).toContain("$ bun test tests/login.test.ts\nbun test v1.4.2"),
    );
    await expect(block.textContent).toContain('Received: "/"');
  },
};

/** Scroll to the end of a truncated response to see how much of it was saved. */
export const CutResponse: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, "cat logs/build.log"));
    const block = await canvas.findByRole("region", { name: "Ran cat logs/build.log" });
    const words = await within(block).findByText("Showing the first 1 MB of 3.2 MB.");
    block.scrollTop = block.scrollHeight;
    await waitFor(() => expect(words).toBeVisible());
  },
};

/** Several steps can be open at once, each in its own block. */
export const TwoOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, "src/auth/login.ts"));
    await userEvent.click(rowButton(canvas, "bun test tests/login.test.ts"));
    await waitFor(() => expect(canvas.getAllByRole("region")).toHaveLength(2));
  },
};

/** You can open a step only after it finishes. */
export const RunningStepDoesNotOpen: Story = {
  args: {
    working: true,
    items: [
      ...items.slice(0, 4),
      step(4, {
        stepKind: "execute",
        title: "bun test tests/login.test.ts",
        status: "running",
        endedAt: null,
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByText("Running").closest("li");
    if (row === null) throw new Error("The running step has no row.");
    await expect(within(row).queryByRole("button")).toBeNull();
    await expect(canvas.getAllByRole("button", { expanded: false })).toHaveLength(2);
  },
};

/** While details load, the block shows placeholders and announces its status to screen readers. */
export const Loading: Story = {
  args: { loadStep: () => new Promise<StepDetail>(() => {}) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, "src/auth/login.ts"));
    await expect(await canvas.findByRole("status", { name: "Loading step" })).toBeVisible();
  },
};

let failures = 0;

/** If the request fails, the block explains why and offers Try again. */
export const LoadFails: Story = {
  args: {
    loadStep: async (stepId: string) => {
      failures += 1;
      if (failures % 2 === 1) throw new ApiError("unreachable", null, null, "Offline.");
      return loadStep(stepId);
    },
  },
  play: async ({ canvasElement }) => {
    failures = 0;
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, "src/auth/login.ts"));
    const block = await canvas.findByRole("region", { name: "Read src/auth/login.ts" });
    await expect(
      await within(block).findByText("Unable to load this step. Unable to connect to the server."),
    ).toBeVisible();
    await userEvent.click(within(block).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(block).getByText("File path")).toBeVisible());
  },
};

/**
 * On a phone, tapping a step opens a sheet on it: titled with the step, with Request and
 * Response. Back shows the reply's work, titled "Summary": its notes with a dot and its steps,
 * each leading on to its details. Close puts the sheet away.
 */
export const OnPhone: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // On phones, each step opens a dialog and has no chevron in the chat.
    const row = rowButton(canvas, "bun test tests/login.test.ts");
    await expect(row).toHaveAttribute("aria-haspopup", "dialog");
    await expect(row).not.toHaveAttribute("aria-expanded");
    await userEvent.click(row);
    const sheet = await screen.findByRole("dialog");
    await expect(within(sheet).getByText("Ran")).toBeVisible();
    await waitFor(() => expect(within(sheet).getByText("Command")).toBeVisible());
    await expect(within(sheet).getByRole("heading", { name: "Response" })).toBeVisible();
    await expect(sheet.textContent).toContain('Received: "/"');

    await userEvent.click(within(sheet).getByRole("button", { name: "Back" }));
    await expect(within(sheet).getByText("Summary")).toBeVisible();
    await expect(within(sheet).getByText("I'll look at the sign-in code first.")).toBeVisible();
    // The reply's last words are its answer, not a note between steps.
    await expect(within(sheet).queryByText("The handler always goes home.")).toBeNull();

    await userEvent.click(rowButton(within(sheet), "src/auth/login.ts"));
    await waitFor(() => expect(within(sheet).getByText("File path")).toBeVisible());
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Focus goes back to the row that opened it, so the next Tab carries on from there.
    await waitFor(() => expect(row).toHaveFocus());

    // From the keys: Enter opens it, Escape closes it, and the row has focus again.
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  },
};

/** The Summary sheet lists the steps and notes in a reply. */
export const OnPhoneSummary: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(rowButton(canvas, "src/auth/login.ts"));
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: "Back" }));
    await expect(within(sheet).getByText("Summary")).toBeVisible();
  },
};
