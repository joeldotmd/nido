import type { AppRequest } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { delay, http, HttpResponse } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { AllowAppPage } from "./AllowAppPage";

const REQUEST_URL = "/v1/apps/requests/:code";

const meta = {
  title: "Nido/AllowAppPage",
  component: AllowAppPage,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen", docs: { story: { inline: false, iframeHeight: 460 } } },
  args: { code: "k7qf2mxw" },
} satisfies Meta<typeof AllowAppPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const showing = (request: AppRequest) => ({
  demoHandlers: [http.get(REQUEST_URL, () => HttpResponse.json(request))],
});

let request: AppRequest;
const answering: Pick<Story, "beforeEach" | "parameters"> = {
  beforeEach: () => {
    request = { status: "waiting", app: "ChatGPT" };
  },
  parameters: {
    demoHandlers: [
      http.get(REQUEST_URL, () => HttpResponse.json(request)),
      http.post<never, { allowed: boolean }>(REQUEST_URL, async ({ request: sent }) => {
        const { allowed } = await sent.json();
        request = { status: allowed ? "allowed" : "denied", app: "ChatGPT" };
        return HttpResponse.json(request);
      }),
    ],
  },
};

export const Loading: Story = {
  parameters: { demoHandlers: [http.get(REQUEST_URL, () => delay("infinite"))] },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await waitFor(() => expect(page.getByRole("status")).toHaveTextContent("Loading"));
    await expect(page.queryByRole("heading")).toBeNull();
    await expect(page.queryByRole("button")).toBeNull();
  },
};

export const Waiting: Story = {
  parameters: showing({ status: "waiting", app: "ChatGPT" }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole("heading", { name: "Allow ChatGPT to make changes?" });
    await expect(
      page.getByText(
        "ChatGPT will be able to create and edit files in your Nests and repositories. You can turn this off at any time in Settings › Connected apps.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Deny" })).toBeVisible();
  },
};

export const WaitingPhone: Story = { ...Waiting, globals: { viewport: { value: "phone" } } };

export const Allow: Story = {
  ...answering,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("button", { name: "Allow" }));
    const title = await page.findByRole("heading", { name: "ChatGPT can now make changes" });
    await waitFor(() => expect(title).toHaveFocus());
    await expect(page.queryByRole("button")).toBeNull();
  },
};

export const Deny: Story = {
  ...answering,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(await page.findByRole("button", { name: "Deny" }));
    const title = await page.findByRole("heading", { name: "ChatGPT can't make changes" });
    await waitFor(() => expect(title).toHaveFocus());
    await expect(
      page.getByText("You can allow changes later in Settings › Connected apps."),
    ).toBeVisible();
    await expect(page.queryByRole("button")).toBeNull();
  },
};

export const Expired: Story = {
  parameters: showing({ status: "expired", app: "ChatGPT" }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole("heading", { name: "Request expired" });
    await expect(
      page.getByText("To get a new link, ask ChatGPT to make the change again."),
    ).toBeVisible();
    await expect(page.queryByRole("button")).toBeNull();
  },
};

export const UnknownCode: Story = {
  parameters: showing({ status: "expired", app: null }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole("heading", { name: "Request not found" });
    await expect(
      page.getByText("To get a new link, ask the app to make the change again."),
    ).toBeVisible();
    await expect(page.queryByRole("button")).toBeNull();
  },
};

const failing = (answer: () => Response) => ({
  demoHandlers: [
    http.get(REQUEST_URL, () => HttpResponse.json({ status: "waiting", app: "ChatGPT" })),
    http.post(REQUEST_URL, answer),
  ],
});

const expectAnswerFailed = async (canvasElement: HTMLElement, reason: string) => {
  const page = within(canvasElement);
  const allow = await page.findByRole("button", { name: "Allow" });
  const { top } = allow.getBoundingClientRect();
  await userEvent.click(allow);
  await expect(await page.findByRole("alert")).toHaveTextContent(reason);
  await expect(allow.getBoundingClientRect().top).toBe(top);
  await expect(page.getByRole("button", { name: "Deny" })).toBeVisible();
};

export const NotSaved: Story = {
  parameters: failing(() => new HttpResponse(null, { status: 500 })),
  play: ({ canvasElement }) => expectAnswerFailed(canvasElement, "Change not saved."),
};

export const NoConnection: Story = {
  parameters: failing(() => HttpResponse.error()),
  play: ({ canvasElement }) =>
    expectAnswerFailed(canvasElement, "Unable to connect to the server."),
};
