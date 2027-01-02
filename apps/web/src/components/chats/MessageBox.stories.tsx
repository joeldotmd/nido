import {
  Dictation,
  joinWords,
  type DictationState,
  type SpeechInstallProgress,
} from "@nido/chats/client";
import type { SpeechModel } from "@nido/chats/contract";
import { MessageBox, type BoxDictation } from "@nido/chats/screens";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useMemo, useState, useSyncExternalStore, type ComponentProps } from "react";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";

/** The story holds the draft and clears it after a successful send. */
function BoxWithDraft({ text: start, ...props }: ComponentProps<typeof MessageBox>) {
  const [text, setText] = useState(start);
  return (
    <MessageBox
      {...props}
      text={text}
      onTextChange={(next) => {
        setText(next);
        props.onTextChange(next);
      }}
      onSend={async () => {
        await props.onSend();
        setText("");
      }}
    />
  );
}

const meta = {
  title: "Chats/MessageBox",
  tags: ["autodocs"],
  component: MessageBox,
  parameters: {
    docs: {
      description: {
        component:
          "The message box starts on one row. Focus the text field or type a message to move the controls below it. On phones and whenever an on-screen keyboard is open, the box grows to about half the screen or the space available above the keyboard, whichever is smaller. Otherwise, the field grows to eight lines. The text then scrolls. With the on-screen keyboard open, press Enter for a new line and tap Send to send the message. On a hardware keyboard, Enter sends and Shift+Enter starts a new line. When the agent is working and dictation is off, the empty box shows Stop and hides Send. Type a message or add a file and Send appears to the right of Stop. Tap Send or press Enter on a hardware keyboard to queue the message. If sending fails, the draft stays in the box and the error appears below it. When the agent lists models, the expanded box shows the model button on the left of the bottom row. The button shows only the model name, without an arrow. Once the agent lists its permission modes, the mode button follows the model button. The warning for Bypass permissions stays below the box even on one row. If the Home supports speech models, select Dictate to install one or start dictating. Select Dictate again to close the install card without stopping the download. Use the menu on Dictate to switch speech models. Words that can still change appear dimmed as you speak. Stop dictating keeps the words in your draft. If transcription takes over 1s, three gray dots appear only when no words are dimmed. They pulse softly unless you prefer reduced motion. You can tap Send at any time during dictation, even after you tap Stop dictating. A small spinner replaces the arrow until the last words arrive. The whole message then goes out once, even if you tap again. While you wait, Discard dictation cancels the send and restores your original draft. If transcription fails, nothing is sent. The box keeps the text and shows why. The app uses `leading` for the plus button, `above` for attachments and errors, and `hasFiles` to tell the box when it contains files.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-[768px] px-5 py-6 max-sm:px-4">
        <Story />
      </div>
    ),
  ],
  render: (args) => <BoxWithDraft {...args} />,
  args: {
    text: "",
    onTextChange: fn(),
    placeholder: "Message Fake agent",
    working: false,
    stopShortcut: "Ctrl+.",
    onSend: fn(async () => {}),
    onStop: fn(),
  },
} satisfies Meta<typeof MessageBox>;

export default meta;
type Story = StoryObj<typeof meta>;

const box = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("textbox", { name: "Message Fake agent" });

const frame = (canvasElement: HTMLElement) => {
  const element = box(canvasElement).parentElement;
  if (!element) throw new Error("The message box has no frame");
  return element;
};

const focusedElement = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;

/** Checks whether Send or Stop sits below the text field. */
const isTall = (canvasElement: HTMLElement) => {
  const [send] = within(canvasElement).getAllByRole("button", { name: /^(Send|Stop)$/ });
  if (!send) throw new Error("The message box has no Send or Stop");
  return (
    box(canvasElement).getBoundingClientRect().bottom <= send.getBoundingClientRect().top + 0.5
  );
};

/** Sample controls for the optional slots. */
const controls = {
  leading: (
    <Button variant="secondary" size="icon" aria-label="Leading">
      <UiIcon icon="ui.action.add" />
    </Button>
  ),
  picker: (
    <Button variant="secondary" className="rounded-full">
      Picker
      <UiIcon icon="ui.dropdown.indicator" />
    </Button>
  ),
};

/** The empty box starts on one row with Send dimmed and disabled. */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    await expect(box(canvasElement)).toHaveAttribute("placeholder", "Message Fake agent");
    const send = within(canvasElement).getByRole("button", { name: "Send" });
    await expect(send).toBeDisabled();
    await expect(isTall(canvasElement)).toBe(false);
    // Off, it keeps the fill it has when on, dimmed, so it still reads as a button.
    const off = getComputedStyle(send).backgroundColor;
    await expect(getComputedStyle(send).opacity).toBe("0.5");
    await userEvent.type(box(canvasElement), "x");
    await waitFor(() => expect(send).toBeEnabled());
    await waitFor(() => expect(getComputedStyle(send).backgroundColor).toBe(off));
  },
};

/** Enter sends and empties the box; Shift+Enter starts a new line. */
export const Send: Story = {
  play: async ({ canvasElement, args }) => {
    const field = box(canvasElement);
    await userEvent.type(field, "First line{Shift>}{Enter}{/Shift}second line");
    await expect(field).toHaveValue("First line\nsecond line");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledOnce();
    await waitFor(() => expect(field).toHaveValue(""));
  },
};

/** Focusing the field expands the box. Leaving it empty and moving focus away collapses it. */
export const Focused: Story = {
  play: async ({ canvasElement }) => {
    // Clicking the space around the field should focus it.
    await userEvent.click(frame(canvasElement));
    await expect(box(canvasElement)).toHaveFocus();
    await waitFor(() => expect(isTall(canvasElement)).toBe(true));
    // Send is disabled, so Tab moves focus out of the box.
    await userEvent.tab();
    await expect(box(canvasElement)).not.toHaveFocus();
    await waitFor(() => expect(isTall(canvasElement)).toBe(false));
    await userEvent.click(box(canvasElement));
    await waitFor(() => expect(isTall(canvasElement)).toBe(true));
  },
};

/** The box stays expanded until mouse release so the button above stays under the pointer. */
export const PressOutside: Story = {
  render: (args) => (
    <div className="flex flex-col items-start gap-2">
      <Button variant="secondary">Above</Button>
      <div className="w-full">
        <BoxWithDraft {...args} />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(box(canvasElement));
    await waitFor(() => expect(isTall(canvasElement)).toBe(true));
    const above = within(canvasElement).getByRole("button", { name: "Above" });
    // Share the pointer state between the press and release.
    const mouse = userEvent.setup();
    await mouse.pointer({ keys: "[MouseLeft>]", target: above });
    await expect(above).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(isTall(canvasElement)).toBe(true);
    await mouse.pointer({ keys: "[/MouseLeft]", target: above });
    await waitFor(() => expect(isTall(canvasElement)).toBe(false));
  },
};

/** A draft keeps the box expanded even when the field has no focus. */
export const Draft: Story = {
  args: { text: "Read my notes from this week and turn them into a short summary" },
  play: async ({ canvasElement }) => {
    await expect(box(canvasElement)).not.toHaveFocus();
    await expect(isTall(canvasElement)).toBe(true);
  },
};

/** On one row, the leading control comes before the field and the picker stays hidden. */
export const Controls: Story = {
  args: controls,
  play: async ({ canvasElement }) => {
    await expect(isTall(canvasElement)).toBe(false);
    await expect(within(canvasElement).queryByRole("button", { name: "Picker" })).toBeNull();
    const left = (element: Element) => element.getBoundingClientRect().left;
    const leading = within(canvasElement).getByRole("button", { name: "Leading" });
    await expect(left(leading)).toBeLessThan(left(box(canvasElement)));
  },
};

/**
 * The picker appears just after the leading control on the left. The box stays expanded
 * when the picker takes focus. Click the empty space to its right to focus the field again.
 */
export const ControlsInUse: Story = {
  args: controls,
  play: async ({ canvasElement }) => {
    await userEvent.click(box(canvasElement));
    const picker = await within(canvasElement).findByRole("button", { name: "Picker" });
    const rect = (element: Element) => element.getBoundingClientRect();
    const sendButton = within(canvasElement).getByRole("button", { name: "Send" });
    // Send briefly sits one row lower as the box opens. Measuring then can put
    // the click outside the box.
    await waitFor(() => expect(rect(picker).top).toBe(rect(sendButton).top));
    const leading = rect(within(canvasElement).getByRole("button", { name: "Leading" }));
    const send = rect(sendButton);
    // The wide gap belongs between Picker and Send.
    await expect(rect(picker).left - leading.right).toBeLessThan(10);
    await expect(send.left - rect(picker).right).toBeGreaterThan(50);
    await userEvent.click(picker);
    await expect(picker).toHaveFocus();
    await expect(isTall(canvasElement)).toBe(true);
    // Clicking the frame directly would miss an element covering the gap.
    const between = document.elementFromPoint((rect(picker).right + send.left) / 2, send.top + 5);
    if (!between) throw new Error("There's nothing between the controls.");
    await userEvent.click(between);
    await expect(box(canvasElement)).toHaveFocus();
  },
};

const onPick = fn();

/** The empty box stays expanded as focus moves to the menu and back to the picker. */
export const PickerMenu: Story = {
  args: {
    ...controls,
    picker: (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>{controls.picker}</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => onPick()}>First</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  play: async ({ canvasElement }) => {
    onPick.mockClear();
    const canvas = within(canvasElement);
    await userEvent.click(box(canvasElement));
    const picker = await canvas.findByRole("button", { name: "Picker" });
    await userEvent.click(picker);
    const item = await screen.findByRole("menuitem", { name: "First" });
    await waitFor(() => expect(screen.getByRole("menu")).toContainElement(focusedElement()));
    // An immediate check could miss a collapse after the blur handler returns.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(isTall(canvasElement)).toBe(true);
    await userEvent.click(item);
    await expect(onPick).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(picker).toHaveFocus());
    await expect(isTall(canvasElement)).toBe(true);
    await userEvent.tab();
    await waitFor(() => expect(isTall(canvasElement)).toBe(false));
  },
};

/** The empty box stays expanded when the browser window loses focus. */
export const WindowLosesFocus: Story = {
  play: async ({ canvasElement }) => {
    const field = box(canvasElement);
    await userEvent.click(field);
    await waitFor(() => expect(isTall(canvasElement)).toBe(true));
    // Simulate window blur without changing the active element.
    field.dispatchEvent(new FocusEvent("blur"));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(document.activeElement).toBe(field);
    await expect(isTall(canvasElement)).toBe(true);
  },
};

/** Setting `hasFiles` expands the box and enables Send without text. */
export const FileWithoutText: Story = {
  args: {
    ...controls,
    hasFiles: true,
    above: <div className="bg-muted rounded-small size-12" />,
  },
  play: async ({ canvasElement, args }) => {
    await expect(isTall(canvasElement)).toBe(true);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Send" }));
    await expect(args.onSend).toHaveBeenCalledOnce();
  },
};

/** Clicking Send collapses the empty box. Enter keeps the field focused and the box expanded. */
export const SentByClick: Story = {
  play: async ({ canvasElement }) => {
    const field = box(canvasElement);
    await userEvent.type(field, "Hello{Enter}");
    await waitFor(() => expect(field).toHaveValue(""));
    await expect(field).toHaveFocus();
    await expect(isTall(canvasElement)).toBe(true);
    await userEvent.type(field, "Hello");
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(field).toHaveValue(""));
    await waitFor(() => expect(isTall(canvasElement)).toBe(false));
  },
};

/** Long text grows the box to about eight lines, then it scrolls. */
export const LongText: Story = {
  play: async ({ canvasElement }) => {
    const field = box(canvasElement);
    await userEvent.click(field);
    await userEvent.paste(Array.from({ length: 14 }, (_, line) => `Line ${line + 1}`).join("\n"));
    await waitFor(() => expect(field.scrollHeight).toBeGreaterThan(field.clientHeight));
    const style = getComputedStyle(field);
    const lines =
      (field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) /
      parseFloat(style.lineHeight);
    await expect(Math.round(lines)).toBe(8);
  },
};

/** While the agent works: Stop, a square, with its shortcut in the tooltip. */
export const Working: Story = {
  args: { working: true },
  play: async ({ canvasElement, args }) => {
    const stop = within(canvasElement).getByRole("button", { name: "Stop" });
    await userEvent.hover(stop);
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("StopCtrl+.");
    await userEvent.click(stop);
    await expect(args.onStop).toHaveBeenCalledOnce();
  },
};

/** Type while the agent works to see Send to the right of Stop. Select Send to queue the message. */
export const WorkingWithText: Story = {
  args: { working: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "Send" })).toBeNull();
    await userEvent.type(box(canvasElement), "Also update the README");
    const stop = canvas.getByRole("button", { name: "Stop" });
    const send = canvas.getByRole("button", { name: "Send" });
    await expect(stop.getBoundingClientRect().right).toBeLessThan(
      send.getBoundingClientRect().left,
    );
    await userEvent.click(send);
    await expect(args.onSend).toHaveBeenCalledOnce();
    await expect(args.onStop).not.toHaveBeenCalled();
    await waitFor(() => expect(canvas.queryByRole("button", { name: "Send" })).toBeNull());
    await expect(stop).toBeVisible();
    // Simulate a double-click on Send. Stop is now under the pointer.
    await userEvent.click(stop);
    await expect(args.onStop).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await userEvent.click(stop);
    await expect(args.onStop).toHaveBeenCalledOnce();
  },
};

/** A send that fails keeps the text and says why, until a send works. */
export const Failed: Story = {
  args: {
    onSend: fn(async () => {
      throw new Error("Unable to connect to the server.");
    }),
  },
  play: async ({ canvasElement, args }) => {
    const field = box(canvasElement);
    await userEvent.type(field, "Hello{Enter}");
    const alert = await within(canvasElement).findByRole("alert");
    await expect(alert.textContent).toBe("Unable to connect to the server.");
    await expect(field).toHaveValue("Hello");
    await expect(args.onSend).toHaveBeenCalledOnce();
  },
};

/** A new chat with no folder yet: Send stays off, and Enter doesn't send. */
export const CantSendYet: Story = {
  args: { canSend: false },
  play: async ({ canvasElement, args }) => {
    await userEvent.type(box(canvasElement), "Hello{Enter}");
    await expect(within(canvasElement).getByRole("button", { name: "Send" })).toBeDisabled();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

/** A stand-in phone keyboard: `move` changes its height and says so, as Chromium does. */
class FakeKeyboard extends EventTarget {
  overlaysContent = false;
  height = 0;
  get boundingRect() {
    return { height: this.height };
  }
  move(height: number) {
    this.height = height;
    this.dispatchEvent(new Event("geometrychange"));
  }
}

/** The stand-in keyboard of the story running now. */
let phoneKeyboard = new FakeKeyboard();

/** Returns a cleanup function that restores the original `navigator.virtualKeyboard` after the story. */
const standInKeyboard = () => {
  const own = Object.getOwnPropertyDescriptor(navigator, "virtualKeyboard");
  phoneKeyboard = new FakeKeyboard();
  Object.defineProperty(navigator, "virtualKeyboard", {
    value: phoneKeyboard,
    configurable: true,
  });
  return () => {
    if (own) Object.defineProperty(navigator, "virtualKeyboard", own);
    else Reflect.deleteProperty(navigator, "virtualKeyboard");
  };
};

/**
 * On a phone, the keyboard covers the page only while the box has focus, and the box moves up by
 * the height the keyboard reports, so the page isn't pushed up. The box goes back down when Back or
 * the hide key closes the keyboard, though it keeps focus, and when a tap outside closes it; the
 * overlay then ends once the keyboard is gone. A stand-in keyboard takes the real one's place here,
 * because Chromium takes `overlaysContent` only from the top frame and stories run in a frame.
 */
export const PhoneKeyboard: Story = {
  beforeEach: standInKeyboard,
  play: async ({ canvasElement }) => {
    const keyboard = phoneKeyboard;
    const field = box(canvasElement);
    // The box's own root, which sits above the keyboard.
    const root = field.parentElement?.parentElement;
    if (!root) throw new Error("The message box has no root");
    const lift = () => getComputedStyle(root).paddingBottom;
    await expect(keyboard.overlaysContent).toBe(false);

    await userEvent.click(field);
    await expect(keyboard.overlaysContent).toBe(true);
    keyboard.move(300);
    await waitFor(() => expect(lift()).toBe("300px"));

    // Back or the hide key: the box keeps focus and goes back down.
    keyboard.move(0);
    await waitFor(() => expect(lift()).toBe("0px"));
    await expect(document.activeElement).toBe(field);
    keyboard.move(300);
    await waitFor(() => expect(lift()).toBe("300px"));

    // A tap outside: down at once, and the overlay ends once the keyboard has closed.
    field.blur();
    await waitFor(() => expect(lift()).toBe("0px"));
    await expect(keyboard.overlaysContent).toBe(true);
    keyboard.move(0);
    await expect(keyboard.overlaysContent).toBe(false);
  },
};

/** With the on-screen keyboard open, Enter starts a new line. Tap Send to send both lines. */
export const PhoneKeyboardEnter: Story = {
  beforeEach: standInKeyboard,
  play: async ({ canvasElement, args }) => {
    const field = box(canvasElement);
    await userEvent.click(field);
    phoneKeyboard.move(300);
    await userEvent.type(field, "First line{Enter}second line");
    await expect(field).toHaveValue("First line\nsecond line");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Send" }));
    await expect(args.onSend).toHaveBeenCalledOnce();
    await waitFor(() => expect(field).toHaveValue(""));

    // A short toolbar can appear with a hardware keyboard. Enter should still send.
    await userEvent.click(field);
    phoneKeyboard.move(60);
    await userEvent.type(field, "Hello{Enter}");
    await expect(args.onSend).toHaveBeenCalledTimes(2);
  },
};

/** The box grows to half the screen or the space above the keyboard, whichever is smaller. The text then scrolls. */
export const PhoneKeyboardLongText: Story = {
  beforeEach: standInKeyboard,
  play: async ({ canvasElement }) => {
    const field = box(canvasElement);
    await userEvent.click(field);
    phoneKeyboard.move(200);
    await userEvent.paste(Array.from({ length: 60 }, (_, line) => `Line ${line + 1}`).join("\n"));
    await waitFor(() => expect(field.scrollHeight).toBeGreaterThan(field.clientHeight));
    const room = Math.min(window.innerHeight / 2, window.innerHeight - 200 - 112);
    const height = () => frame(canvasElement).getBoundingClientRect().height;
    await waitFor(() => expect(Math.abs(height() - room)).toBeLessThan(4));
  },
};

const still: DictationState = { phase: "idle", text: "", tail: "", late: false, problem: null };
const dictationIn = (state: Partial<DictationState>): BoxDictation => ({
  state: { ...still, ...state },
  level: () => 0.8,
  start: fn(),
  finish: fn(async () => null),
  discard: fn(),
  install: null,
  models: null,
});

const speechModel: SpeechModel = {
  id: "parakeet",
  name: "Parakeet TDT 0.6B v3",
  shortName: "Parakeet",
  maker: "NVIDIA",
  license: "CC BY 4.0",
  credit: "Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0",
  downloadBytes: 716_514_953,
  installedBytes: null,
  memoryBytes: 830_000_000,
  wordErrorRate: 6.3,
  speed: null,
  languages: ["English"],
  state: "not-installed",
};
const installing = (progress: SpeechInstallProgress): BoxDictation => ({
  ...dictationIn({}),
  install: { model: speechModel, progress, onInstall: fn(), onCancel: fn() },
});
const installCard = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole("region", { name: "Dictation" }));

const menuModel = (facts: Partial<SpeechModel>): SpeechModel => ({
  id: "sample",
  name: "Sample",
  shortName: "Sample",
  maker: "Sample",
  license: "MIT",
  credit: null,
  downloadBytes: 0,
  installedBytes: 1,
  memoryBytes: 1,
  wordErrorRate: null,
  speed: null,
  languages: Array.from({ length: 99 }, (_, at) => `Language ${at + 1}`),
  state: "installed",
  ...facts,
});

const twoModels = (): BoxDictation => ({
  ...dictationIn({}),
  models: {
    installed: [
      menuModel({
        id: "parakeet",
        shortName: "Parakeet",
        wordErrorRate: 6.34,
        speed: { kind: "live", sentenceMs: 600 },
        languages: Array.from({ length: 25 }, (_, at) => `Language ${at + 1}`),
      }),
      // This model has no accuracy figure and hasn't run on this computer.
      menuModel({ id: "small", shortName: "Whisper small" }),
    ],
    inUse: "parakeet",
    onUse: fn(),
    onSettings: fn(),
    error: null,
  },
});

/**
 * Right-click or hold Dictate, or press Shift+F10 with Dictate focused.
 * The menu lists installed models with a check next to the one in use.
 * A tap still starts dictation.
 */
export const DictationModelMenu: Story = {
  args: { dictation: twoModels() },
  play: async ({ canvasElement, args }) => {
    const { models, start } = args.dictation!;
    const dictate = within(canvasElement).getByRole("button", { name: "Dictate" });
    const menu = within(document.body);
    fireEvent.contextMenu(dictate);
    const inUse = await menu.findByRole("menuitemradio", { name: "Parakeet" });
    await expect(inUse).toBeChecked();
    await userEvent.click(menu.getByRole("menuitemradio", { name: "Whisper small" }));
    await expect(models?.onUse).toHaveBeenCalledWith("small");
    await waitFor(() => expect(menu.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(dictate);
    await userEvent.click(await menu.findByRole("menuitem", { name: "Dictation settings" }));
    await waitFor(() => expect(models?.onSettings).toHaveBeenCalledOnce());
    await expect(dictate).toHaveFocus();
    await expect(start).not.toHaveBeenCalled();

    await userEvent.click(dictate);
    await expect(start).toHaveBeenCalledOnce();
    fireEvent.contextMenu(dictate);
    await menu.findByRole("menu");
  },
};

/** Hover over a model in the microphone menu to see its speed, accuracy, and languages. */
export const DictationModelFacts: Story = {
  args: { dictation: twoModels() },
  play: async ({ canvasElement, args }) => {
    const models = args.dictation!.models!;
    const dictate = within(canvasElement).getByRole("button", { name: "Dictate" });
    const menu = within(document.body);
    dictate.focus();
    fireEvent.contextMenu(dictate);
    const parakeet = await menu.findByRole("menuitemradio", { name: "Parakeet" });
    const small = menu.getByRole("menuitemradio", { name: "Whisper small" });
    const labels = (row: HTMLElement) =>
      within(row)
        .getAllByRole("img")
        .map((icon) => icon.getAttribute("aria-label"));
    await expect(labels(parakeet)).toEqual(["Speed: Fast", "Accuracy: 93.7%", "25 languages"]);
    await expect(labels(small)).toEqual(["99 languages"]);
    const card = (text: string) =>
      waitFor(() => expect(menu.getByRole("tooltip")).toHaveTextContent(text));

    await userEvent.hover(within(parakeet).getByText("Parakeet"));
    await card(
      "ParakeetSpeedFastDisplays words as you speakAccuracy93.7%Correct words in English testsLanguages25Language 1, Language 10, Language 11 +22 more",
    );
    // Expanding the language list keeps the menu open. The menu may still be fading in.
    await userEvent.click(within(menu.getByRole("tooltip")).getByRole("button"));
    await card("Language 8, Language 9");
    await waitFor(() => expect(menu.getByRole("menu")).toBeVisible());

    await userEvent.keyboard("{ArrowDown}");
    await card("Whisper smallSpeedNot availableShown after first useAccuracyNot available");
    await userEvent.keyboard("{ArrowRight}");
    await card("Language 98, Language 99");
    await userEvent.keyboard("{ArrowLeft}");
    await card("+96 more");
    // Escape closes the card and leaves the menu open.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu.queryByRole("tooltip")).toBeNull());
    await waitFor(() => expect(menu.getByRole("menu")).toBeVisible());

    // A long press opens the card without selecting the model. The next tap selects it.
    fireEvent.pointerDown(small, { pointerType: "touch" });
    await card("Not available");
    fireEvent.pointerUp(small, { pointerType: "touch" });
    fireEvent.click(small, { detail: 1 });
    await expect(models.onUse).not.toHaveBeenCalled();
    await waitFor(() => expect(menu.getByRole("tooltip")).toBeVisible());
    fireEvent.pointerDown(small, { pointerType: "touch" });
    fireEvent.pointerUp(small, { pointerType: "touch" });
    fireEvent.click(small, { detail: 1 });
    await expect(models.onUse).toHaveBeenCalledWith("small");
    await waitFor(() => expect(menu.queryByRole("menu")).toBeNull());
    await expect(menu.queryByRole("tooltip")).toBeNull();
  },
};

/** The card has the same glass and text colors as the menu next to it. */
const cardMatchesMenu = async (canvasElement: HTMLElement, mode: "light" | "dark") => {
  const dictate = within(canvasElement).getByRole("button", { name: "Dictate" });
  const body = within(document.body);
  dictate.focus();
  fireEvent.contextMenu(dictate);
  await userEvent.hover(await body.findByText("Parakeet"));
  const card = await body.findByRole("tooltip");
  await waitFor(() => expect(card).toBeVisible());
  const menu = body.getByRole("menu");
  const look = (element: HTMLElement) => {
    const { colorScheme, color, backgroundColor, backdropFilter } = getComputedStyle(element);
    return { colorScheme, color, backgroundColor, backdropFilter };
  };
  await waitFor(() => expect(look(card)).toEqual(look(menu)));
  await expect(look(card)).toMatchObject({ colorScheme: mode, backdropFilter: "blur(12px)" });
};

/** With Inverted glass, the menu and the card are dark in the Light theme. */
export const DictationModelFactsInverted: Story = {
  args: { dictation: twoModels() },
  globals: { surface: "inverted-glass" },
  play: ({ canvasElement }) => cardMatchesMenu(canvasElement, "dark"),
};

/** In the Dark theme, the menu and the card are light. */
export const DictationModelFactsInvertedDark: Story = {
  ...DictationModelFactsInverted,
  globals: { surface: "inverted-glass", theme: "dark" },
  play: ({ canvasElement }) => cardMatchesMenu(canvasElement, "light"),
};

/** After a key press, a mouse resting on a model doesn't bring that model's card back. */
export const DictationModelFactsKeys: Story = {
  args: { dictation: twoModels() },
  play: async ({ canvasElement }) => {
    const menu = within(document.body);
    const dictate = within(canvasElement).getByRole("button", { name: "Dictate" });
    // Press a key just as the mouse has rested on Parakeet long enough to open its card.
    const pressOnParakeet = async (key: string) => {
      dictate.focus();
      fireEvent.contextMenu(dictate);
      const parakeet = await menu.findByRole("menuitemradio", { name: "Parakeet" });
      await userEvent.hover(parakeet);
      const card = await menu.findByRole("tooltip");
      await expect(card).toHaveTextContent("Parakeet");
      // The key press waits while the page is busy. By then, the mouse has rested long enough,
      // and the card still has to finish zooming in before it can close.
      const zoom = card.animate({ opacity: [1, 1] }, 1000);
      setTimeout(() => fireEvent.keyDown(parakeet, { key }));
      const busyUntil = performance.now() + 500;
      while (performance.now() < busyUntil);
      await zoom.finished;
    };

    await pressOnParakeet("ArrowDown");
    await waitFor(() => expect(menu.getByRole("tooltip")).toHaveTextContent("Whisper small"));
    await userEvent.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(menu.queryByRole("menu")).toBeNull());

    await pressOnParakeet("Escape");
    await waitFor(() => expect(menu.queryByRole("tooltip")).toBeNull());
    await expect(menu.getByRole("menu")).toBeVisible();
  },
};

/** In a narrow window, the card opens above the menu so every model stays within reach. */
export const DictationModelFactsNarrow: Story = {
  globals: { viewport: { value: "phone" } },
  args: { dictation: twoModels() },
  play: async ({ canvasElement }) => {
    const menu = within(document.body);
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: "Dictate" }), {
      clientX: 320,
      clientY: 800,
    });
    const parakeet = await menu.findByRole("menuitemradio", { name: "Parakeet" });
    const small = menu.getByRole("menuitemradio", { name: "Whisper small" });
    await userEvent.hover(small);
    const card = await menu.findByRole("tooltip");
    await expect(card).toHaveTextContent("Whisper small");
    const clear = () => {
      const [over, under] = [card, menu.getByRole("menu")].map((box) =>
        box.getBoundingClientRect(),
      );
      return over!.bottom <= under!.top || over!.top >= under!.bottom;
    };
    await waitFor(() => expect(clear()).toBe(true));
    // The first model must still be clickable while the second model’s card is open.
    const row = parakeet.getBoundingClientRect();
    const hit = document.elementFromPoint(row.x + row.width / 2, row.y + row.height / 2);
    await expect(parakeet.contains(hit)).toBe(true);

    // The keyboard must reach the last language without moving focus off the model.
    small.focus();
    // The card zooms in as it opens. Measure it at its full size.
    await waitFor(() => expect(card.getBoundingClientRect().width).toBe(card.offsetWidth));
    const from = card.getBoundingClientRect().left;
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(card).toHaveTextContent("Language 99"));
    // The card grows upward without moving sideways. It covers the menu until it has moved up.
    await waitFor(() => expect(card.getBoundingClientRect().height).toBeGreaterThan(400));
    await waitFor(() => expect(clear()).toBe(true));
    await expect(card.getBoundingClientRect().left).toBeCloseTo(from, 0);
    await expect(card.scrollHeight).toBeGreaterThan(card.clientHeight);
    const left = () => card.scrollHeight - card.clientHeight - card.scrollTop;
    for (let presses = 0; presses < 60 && left() > 1; presses++) {
      await userEvent.keyboard("{ArrowDown}");
    }
    await expect(left()).toBeLessThanOrEqual(1);
    await expect(card).toBeVisible();
    await expect(clear()).toBe(true);
  },
};

/** A slow model’s card says that words take longer to appear. */
export const DictationModelFactsSlow: Story = {
  args: {
    dictation: {
      ...dictationIn({}),
      models: {
        installed: [
          menuModel({
            id: "turbo",
            shortName: "Whisper turbo",
            wordErrorRate: 7.83,
            speed: { kind: "slow", sentenceMs: 9_000 },
          }),
        ],
        inUse: "turbo",
        onUse: fn(),
        onSettings: fn(),
        error: null,
      },
    },
  },
  play: async ({ canvasElement }) => {
    const menu = within(document.body);
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: "Dictate" }));
    await userEvent.hover(await menu.findByRole("menuitemradio", { name: "Whisper turbo" }));
    await expect(await menu.findByRole("tooltip")).toHaveTextContent(
      "SpeedSlowDisplays words at each pause, but takes longerAccuracy",
    );
  },
};

/** With a large browser font, the wider card opens above the menu when it no longer fits beside it. */
export const DictationModelFactsLargeFont: Story = {
  globals: { viewport: { value: "tablet" } },
  args: { dictation: twoModels() },
  beforeEach: () => {
    // The card then fits beside the menu in the corner but not in its final place, by at least 60px each.
    document.documentElement.style.fontSize = "22px";
    return () => document.documentElement.style.removeProperty("font-size");
  },
  play: async ({ canvasElement }) => {
    const menu = within(document.body);
    // The menu starts invisible in the window’s corner, where the card would fit beside it.
    // Focus opens the card there. Like a slow device, hold the menu there until its zoom has ended.
    const held = document.createElement("style");
    held.textContent =
      ":has(> [role=menu]) { inset: 0 auto auto 0 !important; transform: none !important; opacity: 0 !important }";
    const appears = new MutationObserver(async () => {
      const row = menu.queryByRole("menuitemradio", { name: "Parakeet", hidden: true });
      if (!row) return;
      appears.disconnect();
      document.head.append(held);
      row.focus();
      await menu.findByRole("tooltip");
      const zooms = menu.getByRole("menu", { hidden: true }).getAnimations();
      await Promise.allSettled(zooms.map((zoom) => zoom.finished));
      // Give the card two frames to check its place while the menu is still in the corner.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      held.remove();
    });
    appears.observe(document.body, { childList: true, subtree: true });
    // A card of the usual width would fit to the left of the menu here.
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: "Dictate" }), {
      clientX: 450,
      clientY: 700,
    });
    const card = await menu.findByRole("tooltip");
    // The card can pass through the right place on its way. Measure once both have stopped moving.
    const list = menu.getByRole("menu");
    await waitFor(() => {
      expect(list.getBoundingClientRect().left).toBeGreaterThan(400);
      for (const box of [list, card]) {
        expect(box.getBoundingClientRect().width).toBeCloseTo(box.offsetWidth, 0);
      }
    });
    await waitFor(() => {
      expect(card.dataset.side).toBe("top");
      const { left, right, bottom } = card.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(window.innerWidth);
      expect(bottom).toBeLessThanOrEqual(list.getBoundingClientRect().top);
    });
  },
};

/** After keyboard navigation, the mouse can expand the list without closing the card. */
export const DictationModelFactsKeyboardThenMouse: Story = {
  args: { dictation: twoModels() },
  play: async ({ canvasElement }) => {
    const menu = within(document.body);
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: "Dictate" }));
    const parakeet = await menu.findByRole("menuitemradio", { name: "Parakeet" });
    menu.getByRole("menuitemradio", { name: "Whisper small" }).focus();
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() => expect(menu.getByRole("tooltip")).toHaveTextContent("Parakeet"));

    await userEvent.hover(parakeet);
    await userEvent.hover(menu.getByRole("tooltip"));
    await userEvent.click(within(menu.getByRole("tooltip")).getByRole("button"));
    // Wait past the close delay to catch a late dismissal from the row.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await expect(menu.getByRole("tooltip")).toHaveTextContent("Language 9");

    await userEvent.unhover(menu.getByRole("tooltip"));
    await waitFor(() => expect(menu.queryByRole("tooltip")).toBeNull());
  },
};

/** Tap Dictate to see what dictation does and how much you’ll need to download. */
export const DictationNotInstalled: Story = {
  args: { dictation: installing({ kind: "none" }) },
  play: async ({ canvasElement, args }) => {
    const card = installCard(canvasElement);
    await expect(card.getByText(/^About 700 MB\./)).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: "Install" }));
    await expect(args.dictation?.install?.onInstall).toHaveBeenCalledOnce();
    await expect(within(canvasElement).getByRole("button", { name: "Dictate" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  },
};

/** Holding Enter on Dictate opens the card. Press Enter again to start the download. */
export const DictationOpenedByEnter: Story = {
  args: { dictation: installing({ kind: "none" }) },
  play: async ({ canvasElement, args }) => {
    within(canvasElement).getByRole("button", { name: "Dictate" }).focus();
    await userEvent.keyboard("{Enter}");
    const install = installCard(canvasElement).getByRole("button", { name: "Install" });
    await waitFor(() => expect(install).toHaveFocus());
    // A simulated keydown never clicks Install, so check that the handler prevents the repeat.
    await expect(fireEvent.keyDown(install, { key: "Enter", repeat: true })).toBe(false);
    await expect(args.dictation?.install?.onInstall).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.dictation?.install?.onInstall).toHaveBeenCalledOnce();
  },
};

/** Keep typing while the model downloads. The card shows progress and lets you cancel. */
export const DictationInstalling: Story = {
  args: {
    text: "Read my notes from this week",
    dictation: installing({
      kind: "running",
      bytes: 212_000_000,
      totalBytes: 716_514_953,
      startedAt: Date.now() - 48_000,
    }),
  },
  play: async ({ canvasElement, args }) => {
    const card = installCard(canvasElement);
    await expect(card.getByRole("status")).toHaveTextContent("Downloading 212 of 717 MB…");
    await expect(within(canvasElement).getByRole("textbox")).toBeEnabled();
    await userEvent.click(card.getByRole("button", { name: "Cancel" }));
    await expect(args.dictation?.install?.onCancel).toHaveBeenCalledOnce();
  },
};

/** The card shows “Dictation is ready.” for 3s before it closes. */
export const DictationReady: Story = {
  args: { dictation: installing({ kind: "ended", end: { kind: "installed" } }) },
  play: async ({ canvasElement }) => {
    const card = installCard(canvasElement);
    await expect(card.getByText("Dictation is ready.")).toBeVisible();
    await expect(card.queryByRole("button")).toBeNull();
  },
};

/** The download failed verification. Select Try again to restart the install. */
export const DictationInstallFailed: Story = {
  args: {
    dictation: installing({ kind: "ended", end: { kind: "failed", reason: "integrity" } }),
  },
  play: async ({ canvasElement }) => {
    const card = installCard(canvasElement);
    await expect(card.getByText("Download failed verification.")).toBeVisible();
    await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
  },
};

/** After you cancel, the card stays open so you can select Install again. */
export const DictationInstallCanceled: Story = {
  args: { dictation: installing({ kind: "ended", end: { kind: "canceled" } }) },
  play: async ({ canvasElement }) => {
    const card = installCard(canvasElement);
    await expect(card.getByText("Installation canceled.")).toBeVisible();
    await expect(card.getByRole("button", { name: "Install" })).toBeVisible();
  },
};

/** Dictate sits to the left of Send. With the model installed, it starts dictation. */
export const DictateButton: Story = {
  args: { dictation: dictationIn({}) },
  play: async ({ canvasElement, args }) => {
    const mic = within(canvasElement).getByRole("button", { name: "Dictate" });
    const send = within(canvasElement).getByRole("button", { name: "Send" });
    await expect(mic.getBoundingClientRect().right).toBeLessThan(send.getBoundingClientRect().left);
    await userEvent.click(mic);
    await expect(args.dictation?.start).toHaveBeenCalledOnce();
  },
};

/** Dimmed words can still change. Select the sound bars to hide or show all the text. */
export const Dictating: Story = {
  args: {
    text: "Read my notes",
    working: true,
    dictation: dictationIn({
      phase: "listening",
      text: "from this week",
      tail: "and turn them into",
      late: true,
    }),
  },
  play: async ({ canvasElement }) => {
    // The dimmed words already show that more are coming, even when transcription is slow.
    await expect(canvasElement.querySelector("[data-slot=coming-words]")).toBeNull();
    const canvas = within(canvasElement);
    const text = canvas.getByText(/^Read my notes from this week/);
    const tail = canvas.getByText("and turn them into");
    await expect(text).toHaveTextContent("Read my notes from this week and turn them into");
    await expect(getComputedStyle(tail).color).not.toBe(getComputedStyle(text).color);
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(canvas.queryByRole("button", { name: "Stop" })).toBeNull();
    await expect(canvas.getByRole("status")).toHaveTextContent("Dictating");
    await expect(canvas.getByRole("button", { name: "Stop dictating" })).toHaveFocus();
    const hide = canvas.getByRole("button", { name: "Hide dictated text" });
    // At level 0.8, the middle bar reaches 19.8px, 80% of the way from 3px to 24px.
    const wave = [...hide.querySelectorAll<HTMLElement>("[data-slot=sound-bars] > span")];
    const middle = wave[(wave.length - 1) / 2];
    // With reduced motion, the bar keeps its full height of 24px.
    const height = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 24 : 19.8;
    await waitFor(() => expect(parseFloat(middle?.style.height ?? "")).toBeCloseTo(height, 1));
    // The bars fill the row between Discard dictation and Stop dictating.
    const edge = (name: string) => canvas.getByRole("button", { name }).getBoundingClientRect();
    const [first, last] = [wave.at(0), wave.at(-1)].map((bar) => bar?.getBoundingClientRect());
    await expect((first?.left ?? 0) - edge("Discard dictation").right).toBeLessThan(16);
    await expect(edge("Stop dictating").left - (last?.right ?? 0)).toBeLessThan(16);
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(hide);
    await expect(text).not.toBeVisible();
    const show = canvas.getByRole("button", { name: "Show dictated text" });
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(show);
    await expect(text).toBeVisible();
  },
};

/**
 * If transcription takes over 1s and no words are dimmed, three gray dots appear.
 * They pulse softly unless you prefer reduced motion. You can still send, stop dictating, or discard.
 */
export const SlowTranscription: Story = {
  args: {
    dictation: dictationIn({
      phase: "listening",
      text: "Read my notes from this week",
      late: true,
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("[data-slot=coming-words]")).toBeVisible();
    const button = (name: string) => within(canvasElement).getByRole("button", { name });
    await expect(button("Send")).toBeEnabled();
    await expect(button("Stop dictating")).toBeEnabled();
  },
};

/** After Stop dictating, you can still select Send or Discard dictation while you wait. */
export const FinishingDictation: Story = {
  args: { dictation: dictationIn({ phase: "finishing", text: "Read my notes" }) },
  play: async ({ canvasElement }) => {
    const button = (name: string) => within(canvasElement).getByRole("button", { name });
    await expect(button("Stop dictating")).toBeDisabled();
    await expect(button("Send")).toBeEnabled();
    await expect(button("Discard dictation")).toBeEnabled();
  },
};

/** If the browser blocks the microphone, the box explains where to allow access. */
export const MicrophoneDenied: Story = {
  args: {
    dictation: dictationIn({ problem: { kind: "microphone", problem: "denied" } }),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Microphone access denied.Allow the microphone for this site in the browser's settings.",
    );
  },
};

/** The dictation error disappears after you send the message successfully. */
export const DictationProblemAfterSend: Story = {
  args: {
    text: "Read my notes",
    dictation: dictationIn({ problem: { kind: "too-slow" } }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Speech model too slow.");
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await expect(args.onSend).toHaveBeenCalledOnce();
    await waitFor(() => expect(canvas.queryByRole("alert")).toBeNull());
  },
};

/** If the last words can’t be transcribed, selecting Send leaves the message unsent. */
export const SendDictationFails: Story = {
  args: {
    text: "Read my notes",
    dictation: { ...dictationIn({ phase: "listening" }), finish: fn(async () => null) },
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Send" }));
    await expect(args.dictation?.finish).toHaveBeenCalledOnce();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

const otherProblems: NonNullable<DictationState["problem"]>[] = [
  { kind: "microphone", problem: "not-found" },
  { kind: "microphone", problem: "insecure-page" },
  { kind: "microphone", problem: "not-supported" },
  { kind: "microphone", problem: "failed" },
  { kind: "microphone-lost" },
  { kind: "too-slow" },
  { kind: "server", error: new Error("Not enough memory.") },
];

/** The message below the box explains why dictation couldn't start or stopped early. */
export const DictationProblems: Story = {
  render: (args) => (
    <div className="flex flex-col gap-4">
      {otherProblems.map((problem, at) => (
        <BoxWithDraft key={at} {...args} dictation={dictationIn({ problem })} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const lines = within(canvasElement).getAllByRole("alert");
    await expect(lines.map(({ textContent }) => textContent)).toEqual([
      "Microphone not found.",
      "Dictation requires HTTPS.",
      "Browser not supported.",
      "Microphone not available.",
      "Microphone disconnected.",
      "Speech model too slow.",
      "Not enough memory.",
    ]);
  },
};

/** Run Dictation with a stand-in microphone and a fixed answer that arrives only at the end. */
function BoxWithDictation({
  text: start,
  lastWords,
  ...props
}: ComponentProps<typeof MessageBox> & { lastWords?: Promise<void> }) {
  const [text, setText] = useState(start);
  const [listeners] = useState(() => new Set<() => void>());
  const dictation = useMemo(
    () =>
      new Dictation({
        transport: {
          start: async () => ({ id: "story" }),
          sound: async () => ({ text: "", tail: "" }),
          finish: async () => {
            await lastWords;
            return { text: "from this week", tail: "" };
          },
          cancel: async () => {},
        },
        microphoneProblem: () => null,
        openMicrophone: async ({ onLost }) => {
          loseMicrophone = onLost;
          return { stop: async () => {}, level: () => 0.8 };
        },
        onEnd: (words) => setText((before) => joinWords(before, words)),
        onChange: () => listeners.forEach((listener) => listener()),
      }),
    [listeners, lastWords],
  );
  const state = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => dictation.state,
  );
  return (
    <MessageBox
      {...props}
      text={text}
      onTextChange={setText}
      dictation={{
        state,
        level: () => dictation.level(),
        start: () => void dictation.start(),
        finish: () => dictation.stop(),
        discard: () => dictation.cancel(),
        install: null,
        models: null,
      }}
    />
  );
}

const pastDoubleClick = () => new Promise((resolve) => setTimeout(resolve, 600));

/** Stop dictating adds the last words to the draft without sending it. */
export const StopDictation: Story = {
  args: { text: "Read my notes" },
  render: (args) => <BoxWithDictation {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    const stop = await canvas.findByRole("button", { name: "Stop dictating" });
    // The second click of a double-click lands on Stop dictating and should do nothing.
    await userEvent.click(stop);
    await expect(stop).toBeInTheDocument();
    await pastDoubleClick();
    await userEvent.click(stop);
    const field = await canvas.findByRole("textbox");
    await expect(field).toHaveValue("Read my notes from this week");
    await expect(canvas.getByRole("status")).toHaveTextContent("Dictation stopped");
    if (window.matchMedia("(pointer: fine)").matches) await expect(field).toHaveFocus();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

const pickModel = fn();

/** Discard dictation restores the draft as it was before you started speaking. */
export const DiscardDictation: Story = {
  args: { text: "Read my notes", leading: <Button onClick={pickModel}>Model</Button> },
  beforeEach: () => void pickModel.mockClear(),
  render: (args) => <BoxWithDictation {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    const discard = await canvas.findByRole("button", { name: "Discard dictation" });
    await pastDoubleClick();
    await userEvent.click(discard);
    await expect(await canvas.findByRole("textbox")).toHaveValue("Read my notes");
    // Model replaces Discard dictation. Only a fresh click should open it.
    const model = canvas.getByRole("button", { name: "Model" });
    fireEvent.click(model, { detail: 2 });
    await expect(pickModel).not.toHaveBeenCalled();
    fireEvent.click(model, { detail: 1 });
    await expect(pickModel).toHaveBeenCalledOnce();
  },
};

/** Send waits for the last words and sends the message once. */
export const SendDictation: Story = {
  render: (args) => <BoxWithDictation {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    await canvas.findByRole("button", { name: "Stop dictating" });
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(args.onSend).toHaveBeenCalledOnce());
  },
};

let lastWords = Promise.withResolvers<void>();
let loseMicrophone = () => {};
/** Tap Send twice after Stop dictating. The whole message goes out once the last words arrive. */
export const SendWaitsForLastWords: Story = {
  args: { text: "Read my notes" },
  beforeEach: () => {
    lastWords = Promise.withResolvers<void>();
  },
  render: (args) => <BoxWithDictation {...args} lastWords={lastWords.promise} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    const stop = await canvas.findByRole("button", { name: "Stop dictating" });
    await pastDoubleClick();
    // Stop dictating starts the wait. Only Send marks the button busy.
    await userEvent.click(stop);
    const send = canvas.getByRole("button", { name: "Send" });
    await expect(send).toBeEnabled();
    await expect(send).not.toHaveAttribute("aria-busy");
    await userEvent.click(send);
    await expect(send).toHaveAttribute("aria-busy", "true");
    await userEvent.click(send);
    await expect(args.onSend).not.toHaveBeenCalled();
    lastWords.resolve();
    await waitFor(() => expect(args.onSend).toHaveBeenCalledOnce());
    await expect(await canvas.findByRole("textbox")).toHaveValue("Read my notes from this week");
  },
};

/**
 * Tap Send after the microphone disconnects. A spinner appears until the last words
 * arrive, then Chats sends the message once and clears “Microphone disconnected.”
 */
export const SendAfterMicrophoneDisconnects: Story = {
  ...SendWaitsForLastWords,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    await canvas.findByRole("button", { name: "Stop dictating" });
    loseMicrophone();
    const send = canvas.getByRole("button", { name: "Send" });
    await userEvent.click(send);
    await expect(send).toHaveAttribute("aria-busy", "true");
    await expect(args.onSend).not.toHaveBeenCalled();
    lastWords.resolve();
    await waitFor(() => expect(args.onSend).toHaveBeenCalledOnce());
    await waitFor(() => expect(canvas.queryByText("Microphone disconnected.")).toBeNull());
  },
};

/** Discard dictation restores the original draft even after you tap Send. Nothing goes out. */
export const DiscardWhileSendWaits: Story = {
  ...SendWaitsForLastWords,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Dictate" }));
    await canvas.findByRole("button", { name: "Stop dictating" });
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await userEvent.click(canvas.getByRole("button", { name: "Discard dictation" }));
    await expect(await canvas.findByRole("textbox")).toHaveValue("Read my notes");
    lastWords.resolve();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(args.onSend).not.toHaveBeenCalled();
    await expect(canvas.getByRole("textbox")).toHaveValue("Read my notes");
  },
};
