import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { InlineCode } from "@/components/nido/code/InlineCode";
import { Button, Input, Toaster, toast, type ToastPosition } from "@nido/ui";
import { MessageLines } from "@/components/nido/MessageLines";

const moved = (to: string) => (
  <>
    Moved from <InlineCode>resources</InlineCode> to <InlineCode>{to}</InlineCode>
  </>
);

function ToasterExample({ position, timeout }: { position?: ToastPosition; timeout?: number }) {
  return (
    <>
      <Button variant="outline" onClick={() => toast.add({ id: "moved", title: moved("areas") })}>
        Show toast
      </Button>
      <Toaster position={position} timeout={timeout} />
    </>
  );
}

const meta = {
  title: "UI/Toast",
  tags: ["autodocs"],
  component: ToasterExample,
  parameters: {
    layout: "centered",
    docs: {
      // The toast area is fixed to the page's edge, so each story gets its own frame.
      story: { inline: false, iframeHeight: 240 },
      description: {
        component:
          "A toast shows a short message and can offer actions. Text sits on the left, buttons on the right and Close in the top right corner. Buttons sit beside a single line of text if they fit. Otherwise they have their own row below it. Use `done` for a checkmark, `error` for an error icon and `choice` for several buttons.\n\nNotification position defaults to the bottom right. Toasts span the screen on phones. When the keyboard opens, they move to the top on the same side and return when it closes. Toasts use the theme's popover colors, panel corners and floating shadow.\n\nScreen readers announce toasts politely. By default, a toast closes after about four seconds. Hovering or focusing it pauses the timer. Press F6 to focus the toast area. Reduced motion turns off the animation. `App` renders one `Toaster`. Call `toast.add({ title })` to show a toast or reuse an `id` to update one.",
      },
    },
  },
  // Toasts live in the one toast manager, so none carries over from another story.
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof ToasterExample>;

export default meta;
type Story = StoryObj<typeof meta>;

const showToast = (canvasElement: HTMLElement) =>
  userEvent.click(within(canvasElement).getByRole("button", { name: "Show toast" }));

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await showToast(canvasElement);
    const shown = await within(document.body).findByRole("dialog");
    await expect(shown).toHaveTextContent("Moved from resources to areas");
    await expect(within(shown).getByText("areas").tagName).toBe("CODE");
    await expect(shown.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
  },
};

/** Adding with the same `id` changes the toast that shows; no second one stacks. */
export const UpdatesInPlace: Story = {
  play: async ({ canvasElement }) => {
    await showToast(canvasElement);
    const body = within(document.body);
    await body.findByRole("dialog");
    toast.add({ id: "moved", title: moved("archive") });
    await waitFor(() =>
      expect(body.getByRole("dialog")).toHaveTextContent("Moved from resources to archive"),
    );
    await expect(body.getAllByRole("dialog")).toHaveLength(1);
  },
};

/** A closed toast stays closed when focus moves into the toast area: pausing touches only timers. */
export const ClosedStaysClosed: Story = {
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    await showToast(canvasElement);
    await body.findByRole("dialog");
    toast.close();
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.keyboard("{F6}");
    await new Promise((resolve) => setTimeout(resolve, 500));
    await expect(body.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

export const StaysWhileFocused: Story = {
  args: { timeout: 400 },
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    await showToast(canvasElement);
    await body.findByRole("dialog");
    await userEvent.keyboard("{F6}");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await expect(body.getByRole("dialog")).toBeInTheDocument();

    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

export const TopCenter: Story = {
  args: { position: "top-center" },
  play: async ({ canvasElement }) => {
    await showToast(canvasElement);
    const shown = await within(document.body).findByRole("dialog");
    await waitFor(() =>
      expect(shown.getBoundingClientRect().top).toBeLessThan(window.innerHeight / 2),
    );
  },
};

/** A left corner holds the toast to the left edge, as a right corner does to the right. */
export const TopLeft: Story = {
  args: { position: "top-left" },
  play: async ({ canvasElement }) => {
    await showToast(canvasElement);
    const shown = await within(document.body).findByRole("dialog");
    await waitFor(() => {
      const { top, left } = shown.getBoundingClientRect();
      expect(top).toBeLessThan(window.innerHeight / 2);
      expect(left).toBeLessThanOrEqual(16);
    });
  },
};

/** Combine text fragments on the same line into one rectangle per visible line. */
function linesOf(element: Element): DOMRect[] {
  const range = document.createRange();
  range.selectNodeContents(element);
  const lines: DOMRect[] = [];
  for (const box of range.getClientRects()) {
    const last = lines.at(-1);
    if (last && centerOf(box) < last.bottom && centerOf(box) > last.top) {
      const left = Math.min(last.left, box.left);
      const right = Math.max(last.right, box.right);
      lines[lines.length - 1] = new DOMRect(left, last.top, right - left, last.height);
    } else lines.push(box);
  }
  return lines;
}

const centerOf = (box: DOMRect) => box.top + box.height / 2;

/** The × lines up with the first line of text, and the text stops short of it. */
async function expectCloseInCorner(shown: HTMLElement) {
  const title = shown.querySelector("[data-slot=toast-title]");
  const icon = shown.querySelector("[data-slot=toast-close] svg");
  if (!title || !icon) throw new Error("The toast has no title or no Close.");
  const [text] = linesOf(title);
  if (!text) throw new Error("The toast title has no visible text.");
  const mark = icon.getBoundingClientRect();
  const firstLine = centerOf(text);
  await expect(Math.abs(mark.top + mark.height / 2 - firstLine)).toBeLessThan(1);
  await expect(text.right).toBeLessThan(mark.left);
}

/**
 * Measure the toast, each line of text, the action button, and the Close icon if present. Exclude
 * the right padding when finding the content edge.
 */
async function partsOf(action: string) {
  const shown = await within(document.body).findByRole("dialog");
  const content = shown.querySelector("[data-slot=toast-content]");
  if (!content) throw new Error("The toast has no content container.");
  const lines = [
    ...shown.querySelectorAll("[data-slot=toast-title], [data-slot=toast-description]"),
  ].flatMap(linesOf);
  const last = lines.at(-1);
  const probe = content.appendChild(document.createElement("div"));
  probe.style.cssText = "position: absolute; width: 1lh; height: var(--control-height-sm)";
  const { width: lineHeight, height: small } = probe.getBoundingClientRect();
  probe.remove();
  if (!last) throw new Error("The toast has no visible text to measure.");
  return {
    toast: shown.getBoundingClientRect(),
    button: within(shown).getByRole("button", { name: action }).getBoundingClientRect(),
    small,
    lineHeight,
    lines,
    last,
    end: content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight),
    close: shown.querySelector("[data-slot=toast-close] svg")?.getBoundingClientRect(),
  };
}

/**
 * Check that the button sits between a single line of text and Close, keeps its standard small
 * height and shares the text's vertical center, with equal padding above and below.
 */
async function expectBeside(action = "Undo") {
  const { toast: box, button, small, lines, last, end, close } = await partsOf(action);
  await expect(lines).toHaveLength(1);
  await expect(button.height).toBeCloseTo(small, 0);
  await expect(button.left - last.right).toBeGreaterThanOrEqual(8);
  if (!close) throw new Error("The toast has no Close.");
  await expect(close.right).toBeCloseTo(end, 0);
  await expect(button.right).toBeLessThan(close.left);
  await expect(Math.abs(centerOf(button) - centerOf(last))).toBeLessThan(1.5);
  await expect(Math.abs(box.bottom - button.bottom - (button.top - box.top))).toBeLessThan(1.5);
}

/** The button has its own row below the last of `count` lines, at the right edge. */
async function expectBelow(count: number, action = "Undo") {
  const { toast: box, button, small, lines, last, end } = await partsOf(action);
  await expect(lines).toHaveLength(count);
  await expect(button.height).toBeCloseTo(small, 0);
  await expect(button.top - last.bottom).toBeGreaterThanOrEqual(8);
  await expect(button.top - last.bottom).toBeLessThanOrEqual(16);
  await expect(button.right).toBeCloseTo(end, 0);
  await expect(last.right).toBeLessThanOrEqual(end + 0.5);
  await expect(box.bottom - button.bottom).toBeGreaterThanOrEqual(8);
  await expectEvenLines(lines);
}

/** Check that the lines are evenly spaced. */
async function expectEvenLines(lines: DOMRect[]) {
  const steps = lines
    .slice(1)
    .map((line, index) => centerOf(line) - centerOf(lines[index] ?? line));
  for (const step of steps) await expect(Math.abs(step - (steps[0] ?? step))).toBeLessThan(1.5);
}

type ToastOptions = Parameters<typeof toast.add>[0];
const showUndo = (title: ReactNode, options: ToastOptions = {}) =>
  toast.add({ id: "undo", title, actionProps: { children: "Undo" }, timeout: 10_000, ...options });

const phone = { viewport: { value: "phone" } };

/** The message and Undo fit on one line. */
export const WithAction: Story = {
  name: "Undo on the same line as the message",
  play: async () => {
    showUndo("Moved 3 items to trash");
    await expectBeside();
    await expectCloseInCorner(await within(document.body).findByRole("dialog"));
  },
};
export const WithActionDark: Story = {
  ...WithAction,
  name: "Undo on the same line as the message (dark)",
  globals: { theme: "dark" },
};
export const WithActionPhone: Story = {
  ...WithAction,
  name: "Undo on the same line as the message (phone)",
  globals: phone,
};
export const WithActionSharp: Story = {
  ...WithAction,
  name: "Undo on the same line as the message (Sharp)",
  globals: { styleTemplate: "lyra" },
};
export const WithActionLarge: Story = {
  ...WithAction,
  name: "Undo on the same line as the message (Large)",
  globals: { size: "large" },
};

/** Undo stays below the message even when it would fit beside the second line. */
export const BelowSecondLine: Story = {
  name: "Undo below a short second line",
  play: async () => {
    showUndo("Moved “boarding-pass-from-lisbon-to-porto.pdf” to “travel receipts”");
    await expectBelow(2);
  },
};
export const BelowSecondLinePhone: Story = {
  ...BelowSecondLine,
  name: "Undo below a short second line (phone)",
  globals: phone,
};
export const BelowSecondLineSharp: Story = {
  ...BelowSecondLine,
  name: "Undo below a short second line (Sharp)",
  globals: { styleTemplate: "lyra" },
};
export const BelowSecondLineLarge: Story = {
  ...BelowSecondLine,
  name: "Undo below a short second line (Large)",
  globals: { size: "large" },
};

/** The second line fills the row, so Undo goes below it on the right. */
export const BelowTwoLines: Story = {
  name: "Undo below two full lines",
  play: async () => {
    showUndo(
      "Moved boarding-pass-from-lisbon-to-porto.pdf to receipts from our summer 2026 trip to Portugal",
    );
    await expectBelow(2);
  },
};
export const BelowTwoLinesDark: Story = {
  ...BelowTwoLines,
  name: "Undo below two full lines (dark)",
  globals: { theme: "dark" },
};
export const BelowTwoLinesSharp: Story = {
  ...BelowTwoLines,
  name: "Undo below two full lines (Sharp)",
  globals: { styleTemplate: "lyra" },
};

/** The message fits on one line, but Undo needs its own row. */
export const BelowOneLine: Story = {
  name: "Undo below one full line",
  play: async () => {
    showUndo("Moved “boarding-pass.pdf” to “receipts”");
    await expectBelow(1);
  },
};

/** A long file name wraps inside the toast even without spaces. */
export const LongName: Story = {
  name: "Undo with a long file name",
  play: async () => {
    showUndo("boarding_pass_".repeat(8));
    const { lines, end } = await partsOf("Undo");
    await expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) await expect(line.right).toBeLessThanOrEqual(end + 0.5);
  },
};

/** Undo sits below both the title and description. */
export const BelowSentence: Story = {
  name: "Undo below the description",
  play: async () => {
    showUndo("Moved to trash", { description: "The file stays in the trash for 30 days." });
    await expectBelow(2);
  },
};
export const BelowSentencePhone: Story = {
  ...BelowSentence,
  name: "Undo below the description (phone)",
  globals: phone,
};

/** A line break in the message puts Undo on a separate row. */
export const BelowLastMessageLine: Story = {
  name: "Undo below a path on its own line",
  play: async () => {
    showUndo(<MessageLines message={"Moved 2 items to trash from\n`Docs/receipts`"} />);
    await expectBelow(2);
  },
};

/** The error icon, message, Retry, and Close all fit on one line. */
export const ErrorBesideButton: Story = {
  name: "Retry and Close beside the error message",
  play: async () => {
    showUndo("Upload failed", { type: "error", timeout: 0, actionProps: { children: "Retry" } });
    await expectBeside("Retry");
    await expectCloseInCorner(await within(document.body).findByRole("dialog"));
  },
};
export const ErrorBesideButtonSharpPhone: Story = {
  ...ErrorBesideButton,
  name: "Retry and Close beside the error message (Sharp, phone)",
  globals: { styleTemplate: "lyra", ...phone },
};

/** Align both buttons on the right and keep Close in the top right corner. */
export const TwoButtons: Story = {
  name: "Two buttons on the right",
  play: async () => {
    toast.add({
      id: "undo",
      title: moved("archive"),
      type: "choice",
      timeout: 0,
      data: { choices: ["Open", "Undo"].map((label) => ({ label, onClick: () => {} })) },
    });
    const shown = await within(document.body).findByRole("dialog");
    const { button: undo, end } = await partsOf("Undo");
    await expect(undo.right).toBeCloseTo(end, 0);
    // Measure both buttons together while the toast may still be moving.
    const [open, last] = [...shown.querySelectorAll("[data-slot=toast-choice]")].map((button) =>
      button.getBoundingClientRect(),
    );
    if (!open || !last) throw new Error("Expected two buttons in the toast.");
    await expect(open.right).toBeLessThan(last.left);
    await expect(open.top).toBeCloseTo(last.top, 0);
    await expectCloseInCorner(shown);
  },
};
/** Both buttons fit beside the message on one line. */
export const TwoButtonsOneLine: Story = {
  name: "Two buttons beside the message",
  play: async () => {
    toast.add({
      id: "undo",
      title: "Moved to “Trip plan”",
      type: "choice",
      timeout: 0,
      data: { choices: ["Open", "Undo"].map((label) => ({ label, onClick: () => {} })) },
    });
    await expectBeside("Open");
    await expectBeside("Undo");
  },
};
/** Both buttons stay below the message even when they would fit beside the second line. */
export const TwoButtonsBelowSecondLine: Story = {
  name: "Two buttons below a short second line",
  play: async () => {
    toast.add({
      id: "undo",
      title: "Moved “boarding-pass-from-lisbon-to-porto.pdf” to “receipts”",
      type: "choice",
      timeout: 0,
      data: { choices: ["Open", "Undo"].map((label) => ({ label, onClick: () => {} })) },
    });
    await expectBelow(2);
    const { button: open, last } = await partsOf("Open");
    await expect(open.top).toBeGreaterThan(last.bottom);
    await expectCloseInCorner(await within(document.body).findByRole("dialog"));
  },
};
export const TwoButtonsBelowSecondLineLarge: Story = {
  ...TwoButtonsBelowSecondLine,
  name: "Two buttons below a short second line (Large)",
  globals: { size: "large" },
};
export const TwoButtonsPhone: Story = {
  ...TwoButtons,
  name: "Two buttons on the right (phone)",
  globals: phone,
};

/** With `actionProps`, a button; with `timeout: 0`, it stays until it's acted on or closed. */
export const WithActionAndClose: Story = {
  play: async () => {
    const body = within(document.body);
    toast.add({
      id: "stays",
      title: moved("archive"),
      actionProps: { children: "Finish move" },
      timeout: 0,
    });
    const shown = await body.findByRole("dialog");
    const finish = within(shown).getByRole("button", { name: "Finish move" });
    await expect(finish).toBeVisible();
    await userEvent.keyboard("{F6}");
    const close = within(shown).getByRole("button", { name: "Close" });
    await expect(finish.getBoundingClientRect().top).toBeGreaterThan(
      close.getBoundingClientRect().bottom - 1,
    );
    await expectCloseInCorner(shown);
    await userEvent.click(close);
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

/**
 * The button keeps the focus in the field, so the keyboard stays open while it raises a toast that
 * stays until it's closed.
 */
function TypingExample({ position }: { position?: ToastPosition }) {
  return (
    <div className="flex flex-col gap-3">
      <Input aria-label="Note" placeholder="Tap to type" />
      <Button
        variant="outline"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => toast.add({ title: moved("areas"), timeout: 0 })}
      >
        Show toast
      </Button>
      <Toaster position={position} />
    </div>
  );
}

/**
 * The check on a real phone or tablet: open this story on its own page, tap the field so the
 * keyboard opens, then Show toast. The toast shows at the top; close the keyboard and it goes back
 * to the bottom. A toast raised before the keyboard opens moves up too.
 */
export const WhileTyping: Story = {
  render: (args) => <TypingExample {...args} />,
  globals: { viewport: { value: "phone" } },
};

/** The faked visual viewport of the story that runs: a keyboard's height shorter than the window. */
let fakeKeyboard = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });

/** A visual viewport a keyboard's height shorter than the window, as a phone's with its keyboard open. */
function fakeKeyboardViewport() {
  const real = Object.getOwnPropertyDescriptor(window, "visualViewport");
  fakeKeyboard = Object.assign(new EventTarget(), {
    height: window.innerHeight - 320,
    scale: 1,
    offsetTop: 0,
  });
  Object.defineProperty(window, "visualViewport", { value: fakeKeyboard, configurable: true });
  return () => {
    if (real) Object.defineProperty(window, "visualViewport", real);
    else Reflect.deleteProperty(window, "visualViewport");
  };
}

/**
 * The keyboard closing, as when the field lets go of the focus: the visible part is whole again.
 */
function closeKeyboard() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  fakeKeyboard.height = window.innerHeight;
  fakeKeyboard.dispatchEvent(new Event("resize"));
}

const atTop = (shown: HTMLElement) =>
  expect(shown.getBoundingClientRect().top).toBeLessThan(window.innerHeight / 2);
const atBottom = (shown: HTMLElement) =>
  expect(shown.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight / 2);

/**
 * With a keyboard's worth of the screen hidden: a toast shows where the setting says until a text
 * field has focus, then moves to the top with the next one, and both go back when the field lets go
 * of the focus and the keyboard closes.
 */
export const AboveKeyboard: Story = {
  render: (args) => <TypingExample {...args} />,
  globals: { viewport: { value: "phone" } },
  beforeEach: fakeKeyboardViewport,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(document.body);
    await showToast(canvasElement);
    const first = await body.findByRole("dialog");
    await waitFor(() => atBottom(first));

    await userEvent.click(canvas.getByRole("textbox", { name: "Note" }));
    await waitFor(() => atTop(first));
    await showToast(canvasElement);
    await waitFor(() => expect(body.getAllByRole("dialog")).toHaveLength(2));
    for (const shown of body.getAllByRole("dialog")) await waitFor(() => atTop(shown));

    closeKeyboard();
    for (const shown of body.getAllByRole("dialog")) await waitFor(() => atBottom(shown));
  },
};

/** Waits until `element` has stopped moving, such as a toast sliding in. */
async function settled(element: HTMLElement) {
  let before = "";
  await waitFor(async () => {
    const now = JSON.stringify(element.getBoundingClientRect());
    await new Promise(requestAnimationFrame);
    expect(JSON.stringify(element.getBoundingClientRect())).toBe(now);
    expect(now).toBe(before || now);
    before = now;
  });
}

/**
 * Presses the button `find` picks on a toast while typing. The press moves the focus onto the
 * button first, and the button must still be under the press when it ends, or the press lands on
 * the page behind and does nothing.
 */
async function pressWhileTyping(
  canvasElement: HTMLElement,
  find: (shown: HTMLElement) => HTMLElement,
) {
  const user = userEvent.setup();
  const body = within(document.body);
  await user.click(within(canvasElement).getByRole("textbox", { name: "Note" }));
  const action = fn();
  toast.add({
    title: moved("areas"),
    timeout: 0,
    actionProps: { children: "Finish move", onClick: action },
  });
  const shown = await body.findByRole("dialog");
  await waitFor(() => atTop(shown));
  // A new toast starts above the window and can sit there a few frames before it slides in, so
  // `settled()` alone may pass too early. `elementFromPoint()` finds nothing outside the window.
  await waitFor(() => expect(shown.getBoundingClientRect().top).toBeGreaterThanOrEqual(0));
  await settled(shown);
  const button = find(shown);
  const { left, top, width, height } = button.getBoundingClientRect();

  await user.pointer({ keys: "[MouseLeft>]", target: button });
  await expect(button).toHaveFocus();
  await new Promise(requestAnimationFrame);
  const under = document.elementFromPoint(left + width / 2, top + height / 2);
  await expect(under?.closest("button")).toBe(button);
  await user.pointer({ keys: "[/MouseLeft]", target: button });
  return { action, body };
}

/** A press on a toast's action while typing reaches it, though it takes the focus from the field. */
export const PressActionWhileTyping: Story = {
  render: (args) => <TypingExample {...args} />,
  globals: { viewport: { value: "phone" } },
  beforeEach: fakeKeyboardViewport,
  play: async ({ canvasElement }) => {
    const { action } = await pressWhileTyping(canvasElement, (shown) =>
      within(shown).getByRole("button", { name: "Finish move" }),
    );
    await expect(action).toHaveBeenCalledOnce();
  },
};

/** A press on a toast's Close while typing closes it. */
export const PressCloseWhileTyping: Story = {
  ...PressActionWhileTyping,
  play: async ({ canvasElement }) => {
    const { body } = await pressWhileTyping(canvasElement, (shown) => {
      // Base UI hides Close from screen readers until the toast area has focus.
      const close = shown.querySelector('[data-slot="toast-close"]');
      if (!(close instanceof HTMLElement)) throw new Error("The toast has no Close");
      return close;
    });
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

/** A left corner keeps the toasts on the left while they're at the top. */
export const AboveKeyboardLeft: Story = {
  ...AboveKeyboard,
  args: { position: "bottom-left" },
  globals: { viewport: { value: "tablet" } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("textbox", { name: "Note" }));
    await showToast(canvasElement);
    const shown = await within(document.body).findByRole("dialog");
    await waitFor(() => {
      atTop(shown);
      expect(shown.getBoundingClientRect().left).toBeLessThanOrEqual(16);
    });
  },
};

/**
 * The error icon appears beside the title. Save anyway has its own row below the reason,
 * and Close stays in the top right corner. The toast stays open until dismissed.
 */
export const ErrorToast: Story = {
  play: async () => {
    toast.add({
      id: "error",
      title: "“Trip plan” couldn’t be saved",
      description: "This file is read-only.",
      type: "error",
      timeout: 0,
      actionProps: { children: "Save anyway" },
    });
    const shown = await within(document.body).findByRole("dialog");
    await expectBelow(2, "Save anyway");
    await expectCloseInCorner(shown);
    await expect(shown.querySelector("svg")).not.toBeNull();
    const title = within(shown).getByText("“Trip plan” couldn’t be saved");
    await expect(getComputedStyle(title).fontWeight).toBe("600");
  },
};
export const ErrorToastDark: Story = { ...ErrorToast, globals: { theme: "dark" } };
export const ErrorToastPhone: Story = {
  ...ErrorToast,
  globals: { viewport: { value: "phone" } },
};

/** Use a checkmark to confirm that an action succeeded. */
export const DoneToast: Story = {
  play: async () => {
    toast.add({ id: "done", title: "iPhone added", type: "done", timeout: 0 });
    const shown = await within(document.body).findByRole("dialog");
    const title = within(shown).getByText("iPhone added");
    await expect(title).toBeVisible();
    await expect(getComputedStyle(title).fontWeight).toBe("400");
    await expectCloseInCorner(shown);
    await expect(shown.querySelector("svg")).not.toBeNull();
  },
};
