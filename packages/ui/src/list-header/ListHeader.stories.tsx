import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { Button } from "../components/button";
import { UiIcon } from "../icons/UiIcon";
import { ListHeader } from "./ListHeader";

const NAMES = ["Inbox", "Projects", "Reading list", "Recipes", "Travel"];

/** The header over a short list, filtered by name as the left panel's lists are. */
function ListHeaderExample({
  initialFilter = "",
  withNew = false,
}: {
  initialFilter?: string;
  /** Shows a "New page" button beside the box, as the Pages list does. */
  withNew?: boolean;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const shown = NAMES.filter((name) => name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="bg-sidebar text-sidebar-foreground flex w-[248px] flex-col border pt-1">
      <ListHeader filterLabel="Search pages" filter={filter} onFilterChange={setFilter}>
        {withNew ? (
          <Button size="icon-sm" aria-label="New page">
            <UiIcon icon="ui.action.add" size="text" />
          </Button>
        ) : null}
      </ListHeader>
      {shown.length === 0 ? (
        <p className="text-ui-sm text-muted-foreground px-3.5 py-2">No matches</p>
      ) : (
        <ul aria-label="Pages" className="text-ui-sm px-1.5 pb-3">
          {shown.map((name) => (
            <li key={name} className="flex h-9 items-center px-2.5">
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const meta = {
  title: "UI/ListHeader",
  tags: ["autodocs"],
  component: ListHeaderExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'The top of each list in the left panel: a search box that narrows the list as you type, such as "Search pages". Its children go to its right, on the same row: the list\'s "New" button, which the Web draws on a computer (a phone gets a floating button instead). Escape in the box empties it. The box is a 34px pill that takes the room the button leaves; on a phone, 40px.',
      },
    },
  },
} satisfies Meta<typeof ListHeaderExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const WithNewButton: Story = {
  args: { withNew: true },
};

export const WithResults: Story = {
  args: { initialFilter: "re" },
};

export const NoResults: Story = {
  args: { initialFilter: "zebra" },
};

export const Filters: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const filter = canvas.getByRole("textbox", { name: "Search pages" });
    await userEvent.type(filter, "rec");
    await expect(canvas.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Recipes",
    ]);
    await userEvent.type(filter, "x");
    await expect(canvas.getByText("No matches")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(filter).toHaveValue("");
    await expect(canvas.getAllByRole("listitem")).toHaveLength(NAMES.length);
  },
};
