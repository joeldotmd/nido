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
          "Shows the reason where the content would appear, next to Try again. The `ApiError` kind determines the sentence. Other errors say the subject couldn't be loaded. Try again calls `onRetry`.",
      },
    },
  },
  args: {
    subject: "Folder",
    error: new ApiError("unreachable", null, null, "Unable to connect to the server."),
    onRetry: fn(),
  },
} satisfies Meta<typeof LoadError>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Unreachable: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Unable to connect to the server.");
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

export const NotFound: Story = {
  args: {
    subject: "File",
    error: new ApiError("not-found", 404, null, "Not found."),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent("File not found.");
  },
};

/** The Chats list shows that the Nest is missing. */
export const NestNotFound: Story = {
  args: {
    subject: "Chats",
    error: new ApiError("not-found", 404, { code: "nest-not-found" }, "Nest not found."),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent("Nest not found.");
  },
};

/** The message explains how to update the records. There’s no Try again button. */
export const OldIdRecords: Story = {
  args: {
    error: new ApiError(
      "conflict",
      409,
      {
        code: "old-id-records",
        message:
          "The item ID records in “Personal” use an old format. Run `nido catalog refresh` in that Nest with an older version of Nido.",
      },
      "Request refused.",
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("nido catalog refresh").tagName).toBe("CODE");
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const Changed: Story = {
  args: { subject: "Projects", error: new ApiError("conflict", 409, null, "") },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "The projects changed while they were loading.",
    );
  },
};

export const UnexpectedError: Story = {
  args: { subject: "Page", error: new Error("boom") },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "The page couldn't be loaded.",
    );
  },
};
