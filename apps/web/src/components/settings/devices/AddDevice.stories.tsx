import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { Toaster } from "@nido/ui";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { AddDevice } from "./AddDevice";
import { expectErrorBelowButton } from "./expect-error-below-button";

const meta = {
  title: "Settings/AddDevice",
  component: AddDevice,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "In Settings › Devices, choose Add a device. Scan the QR code or enter the 8-character code in another browser. Keep the dialog open until the new browser signs in. The dialog then closes and a notification names the device. If the countdown ends, choose Get a new code. If you close the dialog, close the tab, or reload the page, the browser asks the server to cancel both codes.",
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
    await expect(dialog.getByText("Scan with your camera")).toBeVisible();
    await expect(dialog.getByRole("img", { name: "QR code" })).toBeVisible();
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

/** At `127.0.0.1`, `localhost`, or `[::1]`, a QR code would point to the phone itself. Enter the 8-character code at any address for the same Nido. */
export const OnThisComputer: Story = {
  parameters: {
    demoHandlers: [
      http.post("/v1/devices/codes", () =>
        HttpResponse.json({ id: "c1", code: "K7QF-2MXW", link: null, expiresInMs: 600_000 }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByText("K7QF-2MXW")).toBeVisible());
    await expect(dialog.getByText("Enter this code")).toBeVisible();
    await expect(dialog.queryByRole("img", { name: "QR code" })).toBeNull();
  },
};

/** After 20 wrong guesses across all visitors, the 8-character code disappears. The QR code still works until it expires. */
export const TooManyWrongCodes: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/devices/codes/:id", () =>
        HttpResponse.json({ status: "waiting", codeWorks: false }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByRole("img", { name: "QR code" })).toBeVisible());
    await waitFor(() => expect(dialog.queryByText("K7QF-2MXW")).toBeNull());
    await expect(dialog.getByText("Scan with your camera")).toBeVisible();
    await expect(dialog.getByText(/^Expires in/)).toBeVisible();
  },
};

const canceled = fn();
export const Canceled: Story = {
  parameters: {
    demoHandlers: [
      http.delete("/v1/devices/codes/:id", ({ params }) => {
        canceled(params.id);
        return HttpResponse.json({});
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    canceled.mockClear();
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expect(dialog.getByText("K7QF-2MXW")).toBeVisible());
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(canceled).toHaveBeenCalledTimes(1));
    await expect(canceled).toHaveBeenLastCalledWith("demo-code");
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

let asked = 0;
export const NoNewCode: Story = {
  parameters: {
    demoHandlers: [
      http.post("/v1/devices/codes", () =>
        asked++ === 0
          ? HttpResponse.json({ id: "c1", code: "K7QF-2MXW", link: null, expiresInMs: 600_000 })
          : HttpResponse.error(),
      ),
      http.get("/v1/devices/codes/:id", () => HttpResponse.json({ status: "ended" })),
    ],
  },
  play: async ({ canvasElement }) => {
    asked = 0;
    const dialog = await openDialog(canvasElement);
    await expectErrorBelowButton(
      () => dialog.findByRole("button", { name: "Get a new code" }),
      () => dialog.findByRole("alert"),
      "Unable to connect to the server.",
    );
    await expect(dialog.getByText("Code expired")).toBeVisible();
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
