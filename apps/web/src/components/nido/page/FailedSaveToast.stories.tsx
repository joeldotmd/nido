import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { failedSaveToast } from "./page-save-alerts";
import {
  CHANGES_OTHER_TEXT,
  EDITED_ELSEWHERE,
  NOT_PERMITTED,
  READ_ONLY,
  TRYING_AGAIN,
  tryingAgainIn,
  unableToSave,
} from "./save-sentences";

const saveAnyway = fn();

/** One failed-save toast, as a Page whose save failed shows it. */
function FailedSave({ line, readOnly = false }: { line: string; readOnly?: boolean }) {
  useEffect(() => {
    toast.add(
      failedSaveToast({
        id: "failed-save",
        title: unableToSave("Trip plan"),
        line,
        onSaveAnyway: readOnly ? saveAnyway : undefined,
      }),
    );
  }, [line, readOnly]);
  return <Toaster />;
}

const meta = {
  title: "Nido/Page/FailedSaveToast",
  tags: ["autodocs"],
  component: FailedSave,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          'A save that failed: today\'s toast with an error icon, the title "“{name}” couldn’t be saved" and one line under it. A failed save tried again counts down to its next try (2, 5, 15, then every 30 seconds), and says "Trying again…" while the try is on its way. A save the server\'s permissions block gives that reason and is tried again on the same timer. For a read-only file, the outlined Save anyway button appears on the right. The app won’t try again automatically until you edit the page. A block Core refuses keeps its words, tagged "Conflict" when it changed elsewhere or "Not saved" when the safety check refused it, and the rest saves. The toast stays until it\'s closed or a save goes through.',
      },
    },
  },
  args: { line: tryingAgainIn(5) },
  beforeEach: () => {
    toast.close();
    saveAnyway.mockClear();
  },
} satisfies Meta<typeof FailedSave>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const shown = () =>
  within(document.body).findByRole("dialog", { name: "“Trip plan” couldn’t be saved" });

/** Tried again on a timer: the line counts down to the next try. */
export const TryingAgain: Story = {
  play: async () => {
    const toastShown = await shown();
    await expect(toastShown).toHaveTextContent("Trying again in 5 seconds.");
    // It stays until it's closed.
    await expect(toastShown.querySelector("[data-slot=toast-close]")).toBeVisible();
  },
};
export const TryingAgainDark: Story = { ...TryingAgain, ...dark };
export const TryingAgainPhone: Story = { ...TryingAgain, ...phone };
export const TryingAgainPhoneDark: Story = {
  ...TryingAgain,
  globals: { ...phone.globals, ...dark.globals },
};

/** One second left: "second", singular. */
export const OneSecond: Story = {
  args: { line: tryingAgainIn(1) },
  play: async () => {
    await expect(await shown()).toHaveTextContent("Trying again in 1 second.");
  },
};

/** While the try is on its way. */
export const Trying: Story = {
  args: { line: TRYING_AGAIN },
  play: async () => {
    await expect(await shown()).toHaveTextContent("Trying again…");
  },
};

/** The server's permissions block it: the reason, tried again on the timer. */
export const NotPermitted: Story = {
  args: { line: NOT_PERMITTED },
  play: async () => {
    await expect(await shown()).toHaveTextContent(NOT_PERMITTED);
  },
};

/**
 * For a read-only file, Save anyway appears to the right of the error message when there’s room.
 */
export const ReadOnly: Story = {
  args: { line: READ_ONLY, readOnly: true },
  play: async () => {
    const toastShown = await shown();
    await expect(toastShown).toHaveTextContent(READ_ONLY);
    await userEvent.click(within(toastShown).getByRole("button", { name: "Save anyway" }));
    await expect(saveAnyway).toHaveBeenCalledOnce();
  },
};
export const ReadOnlyDark: Story = { ...ReadOnly, ...dark };
export const ReadOnlyPhone: Story = { ...ReadOnly, ...phone };
export const ReadOnlyPhoneDark: Story = {
  ...ReadOnly,
  globals: { ...phone.globals, ...dark.globals },
};

/** Core's safety check refused a block. */
export const SafetyCheck: Story = {
  args: { line: CHANGES_OTHER_TEXT },
  play: async () => {
    await expect(await shown()).toHaveTextContent(CHANGES_OTHER_TEXT);
  },
};

/** A block whose edit no longer fits the file. */
export const EditedElsewhere: Story = {
  args: { line: EDITED_ELSEWHERE },
  play: async () => {
    await expect(await shown()).toHaveTextContent(EDITED_ELSEWHERE);
  },
};
