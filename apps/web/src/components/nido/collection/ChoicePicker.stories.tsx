import type { FieldDefinition } from "@nido/core/fields-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { choice, FIELDS } from "../../../../.storybook/demo-collection";
import { ChoiceChip } from "./ChoiceChip";
import { ChoicePicker } from "./ChoicePicker";
import type { ChoiceChange } from "./ChoiceMenu";

const demoField = (name: string): FieldDefinition => {
  const field = FIELDS.find((known) => known.name === name);
  if (!field) throw new Error(`The demo Collection has no ${name}.`);
  return field;
};
const AREA = demoField("Area");

/** A property's value with its picker open, keeping what's picked and changed. */
function OpenPicker({
  definition: first,
  picked: start,
}: {
  definition: FieldDefinition;
  picked: string[];
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [definition, setDefinition] = useState(first);
  const [picked, setPicked] = useState(start);
  const [open, setOpen] = useState(true);
  const changeChoice = (name: string, change: ChoiceChange | { name: string }) =>
    setDefinition({
      ...definition,
      choices: definition.choices.map((known) =>
        known.name === name ? { ...known, ...change } : known,
      ),
    });
  return (
    <div className="bg-canvas min-h-dvh p-8">
      <button
        ref={anchor}
        type="button"
        aria-label={definition.name}
        className="border-border flex h-9 w-44 items-center gap-1 border px-2.5"
        onClick={() => setOpen(true)}
      >
        {picked.map((name) => (
          <ChoiceChip key={name} name={name} definition={definition} />
        ))}
      </button>
      {open ? (
        <ChoicePicker
          anchor={anchor}
          definition={definition}
          picked={picked}
          onPick={(next) => {
            setPicked(next);
            const added = next.filter((name) => !definition.choices.some((c) => c.name === name));
            const group = definition.type === "status" ? "to-do" : null;
            setDefinition({
              ...definition,
              choices: [...definition.choices, ...added.map((name) => choice(name, null, group))],
            });
          }}
          choiceActions={{
            onChange: changeChoice,
            onRename: async (name, to) => {
              if (definition.choices.some((known) => known.name === to)) {
                return {
                  saved: false,
                  problem: `A choice named “${to}” already exists in “${definition.name}”.`,
                };
              }
              changeChoice(name, { name: to });
              setPicked(picked.map((each) => (each === name ? to : each)));
              return { saved: true };
            },
            onDelete: (name) => {
              const choices = definition.choices.filter((known) => known.name !== name);
              setDefinition({ ...definition, choices });
              setPicked(picked.filter((each) => each !== name));
            },
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

const meta = {
  title: "Nido/ChoicePicker",
  tags: ["autodocs"],
  component: OpenPicker,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Picks a property's choices: one, which closes it, or several, each with a checkbox. Typing finds a choice, or offers to add what was typed. “…” on a choice renames it, changes its color and a status's group, or deletes it. On a phone it's a panel at the bottom of the screen, which grows with its choices and then scrolls.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  args: { definition: AREA, picked: ["Admin"] },
} satisfies Meta<typeof OpenPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

const phone = { globals: { viewport: { value: "phone" } } };
const field = () => screen.findByRole("combobox");

export const OneChoice: Story = {
  play: async () => {
    await waitFor(async () => expect(await field()).toHaveFocus());
    // The page must never show through the field.
    const frame = (await field()).parentElement!;
    await expect(getComputedStyle(frame).backgroundColor).not.toMatch(/rgba|\//);
    await expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Admin");
  },
};

export const SeveralChoices: Story = {
  args: { definition: demoField("Tags"), picked: ["forms", "urgent"] },
};

/** Under its three groups. */
export const Status: Story = {
  args: { definition: demoField("Status"), picked: ["To do"] },
};

/** Typing finds a choice; Enter takes the first. */
export const Finding: Story = {
  play: async () => {
    await userEvent.type(await field(), "he");
    await expect(screen.getAllByRole("option")).toHaveLength(2);
  },
};

/** A new status goes under To do. */
export const Adding: Story = {
  args: { definition: demoField("Status"), picked: ["To do"] },
  play: async () => {
    await userEvent.type(await field(), "Someday");
    // Typing can finish while the picker is still fading in.
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Create Someday" })).toBeVisible(),
    );
  },
};

/** The status menu shows the name, group, color and Delete choice. */
export const StatusMenu: Story = {
  args: { definition: demoField("Status"), picked: ["To do"] },
  play: async () => {
    await field();
    await userEvent.click(screen.getByRole("button", { name: "Change In progress" }));
    const menu = within(await screen.findByRole("dialog", { name: "In progress" }));
    // It fades in.
    await waitFor(() =>
      expect(menu.getByRole("button", { name: "Blue", pressed: true })).toBeVisible(),
    );
  },
};

/** The field keeps the proposed name and explains why it's taken. */
export const NameTaken: Story = {
  play: async () => {
    await field();
    await userEvent.click(screen.getByRole("button", { name: "Change Home" }));
    const name = await screen.findByRole("textbox", { name: "Choice name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Admin{Enter}");
    const problem = await screen.findByRole("alert");
    await expect(problem).toHaveTextContent("A choice named “Admin” already exists in “Area”.");
    await waitFor(() => expect(problem).toBeVisible());
  },
};

/** A value written in another app, which the property doesn't list. */
export const NotListed: Story = {
  args: { definition: demoField("Status"), picked: ["Waiting"] },
};

export const NoChoicesYet: Story = {
  args: { definition: { ...AREA, name: "With", choices: [] }, picked: [] },
};

export const Phone: Story = phone;

/** The panel stops at most of the screen's height, and the choices scroll. */
export const PhoneWithManyChoices: Story = {
  ...phone,
  args: {
    definition: {
      ...AREA,
      choices: [
        ...AREA.choices,
        ..."Work Family Outdoors Travel Money Car School Friends Reading Kitchen Pets"
          .split(" ")
          .map((name) => choice(name, null)),
      ],
    },
  },
};

export const PhoneChoicesMenu: Story = {
  ...phone,
  args: { definition: demoField("Status"), picked: ["To do"] },
  play: async () => {
    await field();
    await userEvent.click(screen.getByRole("button", { name: "Change In progress" }));
    // On a wide window, such as the docs page's, it opens beside the picker.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Blue", pressed: true })).toBeVisible(),
    );
  },
};
