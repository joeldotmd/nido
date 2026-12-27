import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Toaster } from "@nido/ui";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { AddDevice } from "./AddDevice";

const meta = {
  title: "Settings/AddDevice",
  component: AddDevice,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Add a device, beside the title of Settings › Devices. Opening it makes a code that signs in one new browser, and counts down the time it has left. Closing it ends the code. Once another browser uses the code, the dialog closes and a toast names the new device. When the code ends first, Get a new code makes another.",
      },
      story: { inline: false, height: "26rem" },
    },
  },
} satisfies Meta<typeof AddDevice>;

export default meta;
type Story = StoryObj<typeof meta>;

async function openDialog(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "Add a device" }));
  return within(await screen.findByRole("dialog", { name: "Add a device" }));
}

export const ACode: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByText("K7QF-2MXW")).toBeVisible());
    await expect(dialog.getByText("One-time use code")).toBeVisible();
    await expect(dialog.getByText(/^Expires in (10m 0s|9m \d+s)$/)).toBeVisible();
  },
};

export const CodeExpired: Story = {
  parameters: {
    demoHandlers: [http.get("/v1/devices/codes/:id", () => HttpResponse.json({ status: "ended" }))],
  },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByText("Code expired")).toBeVisible());
    await expect(dialog.getByRole("button", { name: "Get a new code" })).toBeEnabled();
    await expect(dialog.queryByText("K7QF-2MXW")).toBeNull();
  },
};

export const DeviceAdded: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/devices/codes/:id", () =>
        HttpResponse.json({ status: "used", browser: "Safari on iPhone" }),
      ),
    ],
  },
  render: () => (
    <>
      <AddDevice />
      <Toaster />
    </>
  ),
  play: async ({ canvasElement }) => {
    await openDialog(canvasElement);
    await waitFor(() => expect(screen.getByText("iPhone added")).toBeVisible());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a device" })).toBeNull());
  },
};

export const NoAnswer: Story = {
  parameters: { demoHandlers: [http.post("/v1/devices/codes", () => HttpResponse.error())] },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByText("Unable to connect to the server.")).toBeVisible());
    await expect(dialog.getByRole("button", { name: "Get a new code" })).toBeEnabled();
  },
};
