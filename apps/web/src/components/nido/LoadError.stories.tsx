import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ApiError } from "@/api/api-client";
import { LoadError } from "./LoadError";

const meta = {
  title: "Nido/LoadError",
  tags: ["autodocs"],
  component: LoadError,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "A plain message in the place that failed to load, worded from the `ApiError` kind, with Try again calling the query's `refetch`. Anything that isn't an `ApiError` reads as a problem on Nido's side.",
      },
    },
  },
  args: {
    subject: "folder",
    error: new ApiError("unreachable", null, null, "Unable to connect to the server."),
    onRetry: fn(),
  },
} satisfies Meta<typeof LoadError>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Unreachable: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Unable to load this folder. Unable to connect to the server.",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

export const NotFound: Story = {
  args: {
    subject: "file",
    error: new ApiError("not-found", 404, null, "The Nido API answered HTTP 404."),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Unable to load this file. It isn't there anymore.",
    );
  },
};

export const UnexpectedError: Story = {
  args: { subject: "Page", error: new Error("boom") },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Unable to load this Page. Nido ran into a problem.",
    );
  },
};
