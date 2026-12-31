import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import type { SignInProblem } from "./sign-in-api";
import { SignInPage } from "./SignInPage";

const answering = (problem: SignInProblem | null) =>
  fn(async (_proof: { code: string }): Promise<SignInProblem | null> => problem);

const meta = {
  title: "Nido/SignInPage",
  tags: ["autodocs"],
  component: SignInPage,
  parameters: { layout: "fullscreen", docs: { story: { inline: false, iframeHeight: 460 } } },
  args: { onSignedIn: fn(), send: answering(null) },
} satisfies Meta<typeof SignInPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const buttonTop = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("button", { name: "Sign in" }).getBoundingClientRect().top;

async function expectErrorBelowButton(canvasElement: HTMLElement, text: string) {
  const page = within(canvasElement);
  const alert = await page.findByRole("alert");
  await expect(alert).toHaveTextContent(text);
  const button = page.getByRole("button", { name: "Sign in" });
  await expect(alert.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    button.getBoundingClientRect().bottom,
  );
  await expect(page.getByLabelText("8-character code")).toHaveAccessibleDescription(text);
}

const enter = async (canvasElement: HTMLElement, code: string) => {
  const page = within(canvasElement);
  await userEvent.type(page.getByLabelText("8-character code"), `${code}{Enter}`);
  return page;
};

export const SignIn: Story = {
  play: async ({ canvasElement, args }) => {
    const page = within(canvasElement);
    const field = page.getByLabelText("8-character code");
    await expect(field).toHaveFocus();
    await expect(field).toHaveAttribute("placeholder", "Enter your code");
    await enter(canvasElement, "k7qf2mxw");
    await expect(args.send).toHaveBeenCalledWith({ code: "k7qf2mxw" });
    await waitFor(() => expect(args.onSignedIn).toHaveBeenCalled());
  },
};

export const HelpOpen: Story = {
  play: async ({ canvasElement }) => {
    const help = within(canvasElement).getByRole("button", { name: "Need a code?" });
    await expect(help).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(help);
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await expect(within(canvasElement).getByText("On the computer")).toBeVisible();
  },
};

export const WrongCode: Story = {
  args: { send: answering({ kind: "wrong-code" }) },
  play: async ({ canvasElement, args }) => {
    const top = buttonTop(canvasElement);
    const page = await enter(canvasElement, "K7QF-2MXV");
    await expectErrorBelowButton(canvasElement, "That code didn't work. Please try again.");
    await expect(buttonTop(canvasElement)).toBe(top);
    const field = page.getByLabelText("8-character code");
    await expect(field).toHaveValue("K7QF-2MXV");
    await expect(field).toBeInvalid();
    await expect(field).toHaveFocus();
    await expect(args.onSignedIn).not.toHaveBeenCalled();
  },
};

export const TooManyTries: Story = {
  args: { send: answering({ kind: "too-many-tries", retryAfterSeconds: 60 }) },
  play: async ({ canvasElement }) => {
    const top = buttonTop(canvasElement);
    const page = await enter(canvasElement, "K7QF-2MXV");
    await expectErrorBelowButton(canvasElement, "Too many tries. Try again in 1 minute.");
    await expect(buttonTop(canvasElement)).toBe(top);
    await expect(page.getByLabelText("8-character code")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeDisabled();
  },
};

export const NoConnection: Story = {
  args: { send: answering({ kind: "unavailable" }) },
  play: async ({ canvasElement }) => {
    const top = buttonTop(canvasElement);
    await enter(canvasElement, "K7QF-2MXV");
    await expectErrorBelowButton(canvasElement, "Sign-in couldn't be confirmed.");
    await expect(buttonTop(canvasElement)).toBe(top);
  },
};

/** The address the page is open at isn't allowed, so trying again wouldn't help. */
export const RefusedAddress: Story = {
  args: { send: answering({ kind: "refused-address" }) },
  play: async ({ canvasElement }) => {
    const top = buttonTop(canvasElement);
    await enter(canvasElement, "K7QF-2MXV");
    await expectErrorBelowButton(canvasElement, "Address blocked for sign-in.");
    await expect(buttonTop(canvasElement)).toBe(top);
  },
};

/** The field and the button work again when the server's wait is over. */
export const AfterTheWait: Story = {
  args: { send: answering({ kind: "too-many-tries", retryAfterSeconds: 0.2 }) },
  play: async ({ canvasElement }) => {
    const page = await enter(canvasElement, "K7QF-2MXV");
    await expect(await page.findByRole("alert")).toBeVisible();
    await waitFor(async () => {
      await expect(page.queryByRole("alert")).toBeNull();
      await expect(page.getByLabelText("8-character code")).toHaveFocus();
    });
  },
};

export const LinkDidNotWork: Story = {
  args: { linkProblem: { kind: "wrong-link" } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expectErrorBelowButton(canvasElement, "The link didn't work. Get a new code below.");
    await expect(page.getByText("On the computer")).toBeVisible();
  },
};
