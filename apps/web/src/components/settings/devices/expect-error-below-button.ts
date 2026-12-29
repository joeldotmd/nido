import { expect, userEvent, waitFor } from "storybook/test";

export async function expectErrorBelowButton(
  findButton: () => Promise<HTMLElement>,
  findError: () => Promise<HTMLElement>,
  text: string,
) {
  const button = await findButton();
  // Wait for the opening animation to finish so it won’t skew the button measurements.
  const dialog = button.closest('[role="dialog"]')!;
  await waitFor(() => expect(dialog.getAnimations()).toHaveLength(0));
  const { top, bottom } = button.getBoundingClientRect();
  await userEvent.click(button);
  const error = await findError();
  await expect(error).toHaveTextContent(text);
  await expect(error.getBoundingClientRect().top).toBeGreaterThanOrEqual(bottom);
  await expect(Math.abs(button.getBoundingClientRect().top - top)).toBeLessThan(1);
}
