import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { DeviceRows } from "./DeviceRows";
import { expectErrorBelowButton } from "./expect-error-below-button";

const meta = {
  title: "Settings/DeviceRows",
  component: DeviceRows,
  tags: ["autodocs"],
  args: { onSignedOut: fn() },
  render: (args) => (
    <div className="divide-border divide-y p-6">
      <DeviceRows {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings › Devices lists your current browser first, followed by the other browsers in order of most recent use. Sign out asks for confirmation. If you sign out of your current browser, the sign-in page opens.",
      },
      story: { inline: false, height: "22rem" },
    },
  },
} satisfies Meta<typeof DeviceRows>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignedInBrowsers: Story = {
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await waitFor(() => expect(rows.getByText("Current device")).toBeVisible());
    await expect(rows.getByText("Active 2h ago")).toBeVisible();
    await expect(rows.getByText("Active yesterday")).toBeVisible();
  },
};

export const SignOutAsksFirst: Story = {
  play: async ({ canvasElement, args }) => {
    const rows = within(canvasElement);
    await userEvent.click(
      await rows.findByRole("button", { name: "Sign out of Safari on iPhone" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Sign out" }));
    await expect(
      dialog.getByText("Sign out of Safari on iPhone? You'll need a new code to sign in again."),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sign out" })).toBeNull());
    await expect(args.onSignedOut).not.toHaveBeenCalled();
  },
};

export const TheBrowserInUse: Story = {
  play: async ({ canvasElement, args }) => {
    const rows = within(canvasElement);
    await userEvent.click(await rows.findByRole("button", { name: "Sign out of Chrome on Mac" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Sign out" }));
    await userEvent.click(dialog.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(args.onSignedOut).toHaveBeenCalledOnce());
  },
};

export const SignOutFailed: Story = {
  parameters: { demoHandlers: [http.delete("/v1/devices/:id", () => HttpResponse.error())] },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await userEvent.click(
      await rows.findByRole("button", { name: "Sign out of Safari on iPhone" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Sign out" }));
    await expectErrorBelowButton(
      () => dialog.findByRole("button", { name: "Sign out" }),
      () => dialog.findByRole("alert"),
      "Unable to connect to the server.",
    );
  },
};

export const NoList: Story = {
  parameters: {
    demoHandlers: [http.get("/v1/devices", () => new HttpResponse(null, { status: 400 }))],
  },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await waitFor(() => expect(rows.getByText("Unknown error.")).toBeVisible());
    await expect(rows.getByRole("button", { name: "Try again" })).toBeVisible();
  },
};
