import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { nestPath, useFolder } from "@/api/content-queries";
import { LoadError } from "@/components/nido/LoadError";
import { Skeleton } from "@nido/ui";
import { demoAnswers } from "./demo-answers";

const nestId = demoAnswers.nest.id;

/** The demo Nest's top folder, read through the demo worker like every story's content. */
function DemoNestTop() {
  const folder = useFolder(nestId, ".");
  if (folder.isPending) {
    return (
      <div role="status" aria-label="Loading folder" aria-busy="true">
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }
  if (folder.isError) {
    return (
      <LoadError subject="folder" error={folder.error} onRetry={() => void folder.refetch()} />
    );
  }
  return (
    <ul className="text-ui-sm">
      {folder.data.items.map((item) => (
        <li key={item.path}>{item.name}</li>
      ))}
    </ul>
  );
}

const meta = {
  title: "Demo/Demo Nest",
  tags: ["autodocs"],
  component: DemoNestTop,
  parameters: {
    layout: "padded",
    docs: {
      // The worker's answers belong to the page, so each state needs a frame of its own.
      story: { inline: false, height: "12rem" },
      description: {
        component:
          "Stories read the demo Nest, recorded from the sample Home by `bun run demo-answers`, through the demo worker (`src/demo/demo-worker.ts`). `parameters.demoState` shows `slow`, `error` or `offline` instead.",
      },
    },
  },
} satisfies Meta<typeof DemoNestTop>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Recorded: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("projects")).toBeVisible();
    // Hidden items stay out until the peek is on.
    await expect(canvas.queryByText(".nido")).toBeNull();
    // A request the demo has no answer for fails instead of going on to a real API.
    const unknown = await fetch("/v1/unknown");
    await expect(unknown.status).toBe(500);
    await expect(await unknown.text()).toContain("The demo has no answer for GET");
  },
};

export const Slow: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveAccessibleName("Loading folder");
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to load this folder. Nido ran into a problem.",
    );
  },
};

export const Offline: Story = {
  parameters: { demoState: "offline" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to load this folder. Unable to connect to the server.",
    );
  },
};

/** The raw files come from the stored copies, with ranges, so audio and video can seek. */
export const RawFiles: Story = {
  tags: ["!autodocs"],
  render: () => <p className="text-ui-sm">The raw files answer whole and with ranges.</p>,
  play: async () => {
    for (const [path, file] of Object.entries(demoAnswers.raw)) {
      const whole = await fetch(nestPath(nestId, "/raw", { path }));
      await expect(whole.status, file).toBe(200);
      const size = (await whole.arrayBuffer()).byteLength;
      await expect(size, file).toBeGreaterThan(16);

      const part = await fetch(nestPath(nestId, "/raw", { path }), {
        headers: { Range: "bytes=0-15" },
      });
      await expect(part.status, file).toBe(206);
      await expect((await part.arrayBuffer()).byteLength, file).toBe(16);
    }
  },
};
