import type { ConnectedApp } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { demoConnectedApps } from "@/demo/demo-connected-apps";
import { expectErrorBelowButton } from "../devices/expect-error-below-button";
import { ConnectedAppRows } from "./ConnectedAppRows";

const meta = {
  title: "Settings/ConnectedAppRows",
  component: ConnectedAppRows,
  tags: ["autodocs"],
  render: () => (
    <div className="p-6">
      <ConnectedAppRows />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings › Connected apps lists pending requests first, then the most recently used apps. When Allow changes is on for an app, it can create, edit, move, and rename files. Remove asks for confirmation. An app on this computer returns to the list the next time you use it, with a read-only connection. Any other app must be connected again.",
      },
      story: { inline: false, height: "22rem" },
    },
  },
} satisfies Meta<typeof ConnectedAppRows>;

export default meta;
type Story = StoryObj<typeof meta>;

const listing = (apps: ConnectedApp[]) => ({
  demoHandlers: [http.get("/v1/apps", () => HttpResponse.json({ apps }))],
});

export const Apps: Story = {
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await waitFor(() => expect(rows.getByText("Last used 5m ago")).toBeVisible());
    await expect(rows.getByText("Last used 5m ago")).toHaveAttribute("aria-hidden", "true");
    await expect(rows.getByText("Last used 5 minutes ago")).toBeInTheDocument();
    await expect(rows.getByText("Not used yet")).toBeVisible();
    await expect(rows.getAllByText("Last used yesterday")[0]).toBeVisible();
  },
};

export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: listing([
    {
      id: "a1",
      name: "ChatGPT",
      runsIn: "signed-in",
      connectedAt: Date.now(),
      lastUsedAt: Date.now(),
      changes: "asking",
    },
    {
      id: "a2",
      name: "AnAppWithAVeryLongNameAndNoSpacesInItThatIsCutAtSixtyFourCharact",
      runsIn: "local",
      connectedAt: Date.now(),
      lastUsedAt: Date.now(),
      changes: "off",
    },
  ]),
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    for (const name of [/^ChatGPT$/, /^AnAppWith/]) {
      const text = (await rows.findByText(name)).parentElement!.getBoundingClientRect();
      const button = rows
        .getByRole("button", { name: new RegExp(`Remove ${name.source.replace(/[$^]/g, "")}`) })
        .getBoundingClientRect();
      await expect(button.left).toBeGreaterThanOrEqual(text.right);
      await expect(button.right).toBeLessThanOrEqual(window.innerWidth);
    }
    for (const [name, control] of [
      [/^ChatGPT$/, rows.getByRole("button", { name: "Allow ChatGPT to make changes" })],
      [/^AnAppWith/, rows.getByText("Allow changes")],
    ] as const) {
      const title = rows.getByText(name).getBoundingClientRect();
      await expect(control.getBoundingClientRect().left).toBeCloseTo(title.left, 0);
      await expect(control.getBoundingClientRect().top).toBeGreaterThanOrEqual(title.bottom);
    }
  },
};

/** When an app is connected twice, the date each one was connected tells them apart. */
export const SameAppTwice: Story = {
  parameters: listing([
    {
      id: "a1",
      name: "ChatGPT",
      runsIn: "signed-in",
      connectedAt: new Date(2026, 11, 20, 10).getTime(),
      lastUsedAt: Date.now(),
      changes: "off",
    },
    {
      id: "a2",
      name: "ChatGPT",
      runsIn: "signed-in",
      connectedAt: new Date(2026, 11, 3, 10).getTime(),
      lastUsedAt: null,
      changes: "off",
    },
  ]),
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await waitFor(() => expect(rows.getByText(/Connected .*Dec 20.* ·/)).toBeVisible());
    await expect(rows.getByText(/Connected .*Dec 3.* · Not used yet/)).toBeVisible();
  },
};

export const Empty: Story = {
  parameters: listing([]),
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(within(canvasElement).getByText("No connected apps yet")).toBeVisible(),
    );
  },
};

let listed: ConnectedApp[] = [];

export const RemoveAsksFirst: Story = {
  beforeEach: () => {
    listed = demoConnectedApps();
  },
  parameters: {
    demoHandlers: [
      http.get("/v1/apps", () => HttpResponse.json({ apps: listed })),
      http.delete("/v1/apps/:id", ({ params }) => {
        listed = listed.filter(({ id }) => id !== params.id);
        return HttpResponse.json({});
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await userEvent.click(await rows.findByRole("button", { name: "Remove ChatGPT" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Remove ChatGPT?" }));
    await expect(
      dialog.getByText("ChatGPT will lose access immediately. You can connect it again later."),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(rows.queryByRole("button", { name: "Remove ChatGPT" })).toBeNull();
    await waitFor(() =>
      expect(rows.getByRole("group", { name: "Apps with access" })).toHaveFocus(),
    );
  },
};

const saving: Pick<Story, "beforeEach" | "parameters"> = {
  beforeEach: () => {
    listed = demoConnectedApps().map((app) =>
      app.name === "Claude" ? { ...app, changes: "asking" } : app,
    );
  },
  parameters: {
    demoHandlers: [
      http.get("/v1/apps", () =>
        HttpResponse.json({
          apps: listed.toSorted(
            (a, b) => Number(b.changes === "asking") - Number(a.changes === "asking"),
          ),
        }),
      ),
      http.patch<{ id: string }, { allowed: boolean }>(
        "/v1/apps/:id",
        async ({ params, request }) => {
          const { allowed } = await request.json();
          listed = listed.map((app) =>
            app.id === params.id ? { ...app, changes: allowed ? "allowed" : "off" } : app,
          );
          return HttpResponse.json(listed.find(({ id }) => id === params.id));
        },
      ),
    ],
  },
};

export const AppAsks: Story = {
  ...saving,
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    const allow = await rows.findByRole("button", { name: "Allow Claude to make changes" });
    await expect(rows.getByText("Requested access to make changes")).toBeVisible();
    const names = rows.getAllByRole("button", { name: /^Remove / });
    await expect(names[0]).toHaveAccessibleName("Remove Claude");
    await userEvent.click(allow);
    const choice = await rows.findByRole("switch", { name: "Allow changes for Claude" });
    await expect(choice).toBeChecked();
    await waitFor(() => expect(choice).toHaveFocus());
    await expect(rows.queryByText("Requested access to make changes")).toBeNull();
  },
};

export const DenyAnApp: Story = {
  ...saving,
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await userEvent.click(
      await rows.findByRole("button", { name: "Deny Claude's request to make changes" }),
    );
    const choice = await rows.findByRole("switch", { name: "Allow changes for Claude" });
    await expect(choice).not.toBeChecked();
    await waitFor(() => expect(choice).toHaveFocus());
  },
};

export const AllowChanges: Story = {
  ...saving,
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    const choice = await rows.findByRole("switch", { name: "Allow changes for Claude Code" });
    await expect(choice).not.toBeChecked();
    await userEvent.click(choice);
    await waitFor(() => expect(choice).toBeChecked());
    await userEvent.click(rows.getByRole("switch", { name: "Allow changes for ChatGPT" }));
    await waitFor(() =>
      expect(rows.getByRole("switch", { name: "Allow changes for ChatGPT" })).not.toBeChecked(),
    );
    await expect(choice).toBeChecked();
  },
};

const switchGoesBack = async (canvasElement: HTMLElement, reason: string) => {
  const rows = within(canvasElement);
  const choice = await rows.findByRole("switch", { name: "Allow changes for Claude Code" });
  await userEvent.click(choice);
  await waitFor(() => expect(rows.getByText(reason)).toBeVisible());
  await expect(choice).not.toBeChecked();
  await expect(choice).toHaveAccessibleDescription(reason);
};

export const ChangeNotSaved: Story = {
  parameters: {
    demoHandlers: [http.patch("/v1/apps/:id", () => new HttpResponse(null, { status: 500 }))],
  },
  play: ({ canvasElement }) => switchGoesBack(canvasElement, "Change not saved."),
};

export const NoConnection: Story = {
  parameters: { demoHandlers: [http.patch("/v1/apps/:id", () => HttpResponse.error())] },
  play: ({ canvasElement }) => switchGoesBack(canvasElement, "Unable to connect to the server."),
};

export const RemoveAnAppOnThisComputer: Story = {
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await userEvent.click(await rows.findByRole("button", { name: "Remove Claude Code" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Remove Claude Code?" }));
    await expect(
      dialog.getByText(
        "Claude Code will be back in this list the next time you use it, with Allow changes turned off.",
      ),
    ).toBeInTheDocument();
  },
};

export const CancelReturnsFocus: Story = {
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    const remove = await rows.findByRole("button", { name: "Remove ChatGPT" });
    await userEvent.click(remove);
    await screen.findByRole("dialog", { name: "Remove ChatGPT?" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(remove).toHaveFocus());
  },
};

export const RemoveFailed: Story = {
  parameters: { demoHandlers: [http.delete("/v1/apps/:id", () => HttpResponse.error())] },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await userEvent.click(await rows.findByRole("button", { name: "Remove ChatGPT" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Remove ChatGPT?" }));
    await expectErrorBelowButton(
      () => dialog.findByRole("button", { name: "Remove" }),
      () => dialog.findByRole("alert"),
      "Unable to connect to the server.",
    );
  },
};

export const NoList: Story = {
  parameters: {
    demoHandlers: [http.get("/v1/apps", () => new HttpResponse(null, { status: 400 }))],
  },
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement);
    await waitFor(() => expect(rows.getByText("Unknown error.")).toBeVisible());
    await expect(rows.getByRole("button", { name: "Try again" })).toBeVisible();
  },
};
