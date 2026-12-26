import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { Alert, AlertDescription, AlertTitle } from "../components/alert";
import { Button } from "../components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../components/card";
import { Checkbox } from "../components/checkbox";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "../components/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/dropdown-menu";
import { Input } from "../components/input";
import { Label } from "../components/label";
import { RadioGroup, RadioGroupItem } from "../components/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../components/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../components/sheet";
import { Skeleton } from "../components/skeleton";
import { Switch } from "../components/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/table";
import { Textarea } from "../components/textarea";
import { Toaster, toast } from "../components/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/tooltip";
import { UiIcon } from "../icons/UiIcon";
import { measureParts } from "./measure-parts";
import { styleTestParts } from "./style-test-parts";
import {
  currentStyleTemplate,
  defaultStyleTemplate,
  isStyleTemplate,
  type StyleTemplate,
} from "./templates";

// “Select list, Vega” sometimes measures a focus ring after expectTemplate clears focus.
// Keep the last 25 entries so the next failure shows what called focus() after blur().
const focusMoves: string[] = [];

function recordFocusMoves() {
  focusMoves.length = 0;
  const start = performance.now();
  const note = (line: string) => {
    focusMoves.push(`${Math.round(performance.now() - start)} ms ${line}`);
    if (focusMoves.length > 25) focusMoves.shift();
  };
  const nameOf = (target: EventTarget | null) =>
    target instanceof Element
      ? `${target.localName}${target.getAttribute("data-slot") ? `[${target.getAttribute("data-slot")}]` : ""}`
      : "nothing";
  const { focus, blur } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    const callers = (new Error().stack ?? "").split("\n").slice(2, 8).join("\n");
    note(`focus() ${nameOf(this)}\n${callers}`);
    focus.call(this, options);
  };
  HTMLElement.prototype.blur = function (this: HTMLElement) {
    note(`blur() ${nameOf(this)}`);
    blur.call(this);
  };
  const onFocusChange = (event: FocusEvent) =>
    note(`${event.type} ${nameOf(event.target)}, other side ${nameOf(event.relatedTarget)}`);
  document.addEventListener("focusin", onFocusChange, true);
  document.addEventListener("focusout", onFocusChange, true);
  return () => {
    HTMLElement.prototype.focus = focus;
    HTMLElement.prototype.blur = blur;
    document.removeEventListener("focusin", onFocusChange, true);
    document.removeEventListener("focusout", onFocusChange, true);
  };
}

const meta = {
  title: "UI/Style templates",
  beforeEach: recordFocusMoves,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "The style test: each story draws Nido's basic components and measures them against the values of shadcn's style for the story's template (`shadcn-values.json`): Luma, or Rhea, Vega, Nova, Maia, Mira or Lyra in the stories named so: corners, heights, widths, padding, gaps, border widths, shadows, text sizes and weights. Colors stay Nido's.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The template a story is drawn in: Storybook's Style switch, which a story's own globals set. */
function templateOf(globals: Record<string, unknown>): StyleTemplate {
  return isStyleTemplate(globals.styleTemplate) ? globals.styleTemplate : defaultStyleTemplate;
}

/**
 * Measures the page against the story's template: the page is drawn in it, every listed part is
 * found, and every value matches.
 */
async function expectTemplate(parts: readonly string[], globals: Record<string, unknown>) {
  const template = templateOf(globals);
  expect(currentStyleTemplate()).toBe(template);
  // Wait for the parts first: measuring adds elements to the page, which would set `waitFor` off
  // again and again.
  const selector = [...new Set(parts.map((part) => part.split(" ")[0]))]
    .map((slot) => `[data-slot="${slot}"]`)
    .join(", ");
  await waitFor(() => {
    const slots = new Set(
      [...document.querySelectorAll(selector)].map((element) => element.getAttribute("data-slot")),
    );
    expect(parts.filter((part) => !slots.has(part.split(" ")[0] ?? ""))).toEqual([]);
  });
  // Without focus, so no focus ring is measured: Nido keeps its own.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  // A focus ring can still be fading when focus moves into a list. Wait for the transition to
  // finish before measuring the shadow. Skip animations that run forever, such as spinners.
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)),
  );
  const { parts: found, differences } = measureParts(document.body, template);
  expect(parts.filter((part) => !found.has(part as never))).toEqual([]);
  expect(differences, `The last focus moves before measuring:\n${focusMoves.join("\n")}`).toEqual(
    [],
  );
}

/** Buttons, fields, choices, a card, notices, a table and a placeholder. */
export const Controls: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button>Save</Button>
        <Button variant="secondary">Cancel</Button>
        <Button variant="outline">
          <UiIcon icon="ui.search" />
          Search
        </Button>
        <Button variant="ghost">More</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="link">Learn more</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm">Small</Button>
        <Button size="lg">Large</Button>
        <Button size="icon-sm" variant="outline" aria-label="Search">
          <UiIcon icon="ui.search" />
        </Button>
        <Button size="icon" variant="outline" aria-label="Search">
          <UiIcon icon="ui.search" />
        </Button>
        <Button size="icon-lg" variant="outline" aria-label="Search">
          <UiIcon icon="ui.search" />
        </Button>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="style-name">Name</Label>
        <Input id="style-name" defaultValue="Nido workspace" />
      </div>
      <Textarea aria-label="Notes" defaultValue="Plans for the week." />
      <div className="flex flex-wrap items-center gap-3">
        <Select defaultValue="name">
          <SelectTrigger aria-label="Sort by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Name</SelectItem>
          </SelectContent>
        </Select>
        <Select defaultValue="name">
          <SelectTrigger size="sm" aria-label="Sort by, small">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Name</SelectItem>
          </SelectContent>
        </Select>
        <Checkbox aria-label="Show hidden files" defaultChecked />
        <Checkbox aria-label="Open in new tab" />
        <RadioGroup defaultValue="grid" aria-label="Layout">
          <RadioGroupItem value="grid" aria-label="Grid" />
          <RadioGroupItem value="list" aria-label="List" />
        </RadioGroup>
        <Switch aria-label="Hide dotfiles" defaultChecked />
        <Switch aria-label="Loop" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>planning</CardTitle>
          <CardDescription>12 items, edited today</CardDescription>
        </CardHeader>
        <CardContent>A card with a title, a description and content.</CardContent>
        <CardFooter>
          <Button size="sm">Open</Button>
        </CardFooter>
      </Card>
      <Alert>
        <AlertTitle>Saved</AlertTitle>
        <AlertDescription>The changes are on disk.</AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <AlertTitle>Unable to save</AlertTitle>
        <AlertDescription>The file is read-only.</AlertDescription>
      </Alert>
      <Table>
        <TableCaption>Files in planning</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Size</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>notes.md</TableCell>
            <TableCell>2 KB</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>1 file</TableCell>
            <TableCell>2 KB</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
      <Skeleton className="h-8 w-40" />
    </div>
  ),
  play: ({ globals }) => expectTemplate(styleTestParts.controls, globals),
};

/** An open menu with every kind of row, and its submenu. */
export const DropdownMenuOpen: Story = {
  name: "Dropdown menu",
  render: () => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">Open menu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Workspace</DropdownMenuLabel>
        <DropdownMenuItem>
          Open
          <DropdownMenuShortcut>⌘O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem checked>Show hidden files</DropdownMenuCheckboxItem>
        <DropdownMenuRadioGroup value="grid">
          <DropdownMenuRadioItem value="grid">Grid</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>inbox</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement, globals }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Open menu" }));
    const page = within(document.body);
    await userEvent.click(await page.findByRole("menuitem", { name: "Move to" }));
    await page.findByRole("menuitem", { name: "inbox" });
    await expectTemplate(styleTestParts.dropdownMenu, globals);
  },
};

/** An open right-click menu with every kind of row, and its submenu. */
export const ContextMenuOpen: Story = {
  name: "Context menu",
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="rounded-card grid h-32 w-64 place-items-center border border-dashed">
        Right-click here
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuLabel>Workspace</ContextMenuLabel>
        <ContextMenuItem>
          Open
          <ContextMenuShortcut>⌘O</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuCheckboxItem checked>Show hidden files</ContextMenuCheckboxItem>
        <ContextMenuRadioGroup value="grid">
          <ContextMenuRadioItem value="grid">Grid</ContextMenuRadioItem>
        </ContextMenuRadioGroup>
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger>Move to</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem>inbox</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement, globals }) => {
    const area = within(canvasElement).getByText("Right-click here");
    const box = area.getBoundingClientRect();
    fireEvent.contextMenu(area, { clientX: box.left + 20, clientY: box.top + 20 });
    const page = within(document.body);
    await userEvent.click(await page.findByRole("menuitem", { name: "Move to" }));
    await page.findByRole("menuitem", { name: "inbox" });
    await expectTemplate(styleTestParts.contextMenu, globals);
  },
};

const folders = Array.from({ length: 40 }, (_, index) => `Folder ${index + 1}`);

/** An open select list, in groups, long enough to scroll both ways. */
export const SelectOpen: Story = {
  name: "Select list",
  render: () => (
    <Select defaultValue="Folder 20">
      <SelectTrigger aria-label="Folder">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Recent</SelectLabel>
          <SelectItem value="inbox">inbox</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>All</SelectLabel>
          {folders.map((folder) => (
            <SelectItem key={folder} value={folder}>
              {folder}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
  play: async ({ canvasElement, globals }) => {
    await userEvent.click(within(canvasElement).getByRole("combobox", { name: "Folder" }));
    const list = await within(document.body).findByRole("listbox");
    // Halfway down, the list can scroll both ways, so both arrows show.
    await waitFor(() => {
      const scroller = list.querySelector('[data-slot="select-group"]')?.parentElement;
      if (scroller) scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
      expect(document.querySelector('[data-slot="select-scroll-up-button"]')).not.toBeNull();
      expect(document.querySelector('[data-slot="select-scroll-down-button"]')).not.toBeNull();
    });
    await expectTemplate(styleTestParts.select, globals);
  },
};

/** An open dialog. */
export const DialogOpen: Story = {
  name: "Dialog",
  render: () => (
    <Dialog open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename note</DialogTitle>
          <DialogDescription>The file is renamed in the Nido Home.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button>Rename</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ globals }) => {
    await within(document.body).findByRole("dialog");
    await expectTemplate(styleTestParts.dialog, globals);
  },
};

/** An open sheet. */
export const SheetOpen: Story = {
  name: "Sheet",
  render: () => (
    <Sheet open>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>notes.md</SheetTitle>
          <SheetDescription>Markdown file in inbox</SheetDescription>
        </SheetHeader>
        <SheetFooter>
          <Button>Open</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  ),
  play: async ({ globals }) => {
    await within(document.body).findByRole("dialog");
    await expectTemplate(styleTestParts.sheet, globals);
  },
};

/** A tooltip, shown on focus. */
export const TooltipOpen: Story = {
  name: "Tooltip",
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline">Hover or focus</Button>
      </TooltipTrigger>
      <TooltipContent>Opens the current item in a new view.</TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement, globals }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: "Hover or focus" }));
    await within(document.body).findByRole("tooltip");
    await expectTemplate(styleTestParts.tooltip, globals);
  },
};

/** A toast. */
export const ToastShown: Story = {
  name: "Toast",
  render: () => <Toaster timeout={0} />,
  play: async ({ globals }) => {
    toast.add({ id: "style-test", title: "Moved to inbox" });
    await within(document.body).findByText("Moved to inbox");
    await expectTemplate(styleTestParts.toast, globals);
    toast.close("style-test");
  },
};

// The same stories in Rhea: each sets the Style switch, as the toolbar does.
const rhea = { styleTemplate: "rhea" };

export const ControlsRhea: Story = { ...Controls, name: "Controls, Rhea", globals: rhea };
export const DropdownMenuOpenRhea: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Rhea",
  globals: rhea,
};
export const ContextMenuOpenRhea: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Rhea",
  globals: rhea,
};
export const SelectOpenRhea: Story = { ...SelectOpen, name: "Select list, Rhea", globals: rhea };
export const DialogOpenRhea: Story = { ...DialogOpen, name: "Dialog, Rhea", globals: rhea };
export const SheetOpenRhea: Story = { ...SheetOpen, name: "Sheet, Rhea", globals: rhea };
export const TooltipOpenRhea: Story = { ...TooltipOpen, name: "Tooltip, Rhea", globals: rhea };
export const ToastShownRhea: Story = { ...ToastShown, name: "Toast, Rhea", globals: rhea };

// And in Maia.
const maia = { styleTemplate: "maia" };

export const ControlsMaia: Story = { ...Controls, name: "Controls, Maia", globals: maia };
export const DropdownMenuOpenMaia: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Maia",
  globals: maia,
};
export const ContextMenuOpenMaia: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Maia",
  globals: maia,
};
export const SelectOpenMaia: Story = { ...SelectOpen, name: "Select list, Maia", globals: maia };
export const DialogOpenMaia: Story = { ...DialogOpen, name: "Dialog, Maia", globals: maia };
export const SheetOpenMaia: Story = { ...SheetOpen, name: "Sheet, Maia", globals: maia };
export const TooltipOpenMaia: Story = { ...TooltipOpen, name: "Tooltip, Maia", globals: maia };
export const ToastShownMaia: Story = { ...ToastShown, name: "Toast, Maia", globals: maia };

// And in Vega.
const vega = { styleTemplate: "vega" };

export const ControlsVega: Story = { ...Controls, name: "Controls, Vega", globals: vega };
export const DropdownMenuOpenVega: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Vega",
  globals: vega,
};
export const ContextMenuOpenVega: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Vega",
  globals: vega,
};
export const SelectOpenVega: Story = { ...SelectOpen, name: "Select list, Vega", globals: vega };
export const DialogOpenVega: Story = { ...DialogOpen, name: "Dialog, Vega", globals: vega };
export const SheetOpenVega: Story = { ...SheetOpen, name: "Sheet, Vega", globals: vega };
export const TooltipOpenVega: Story = { ...TooltipOpen, name: "Tooltip, Vega", globals: vega };
export const ToastShownVega: Story = { ...ToastShown, name: "Toast, Vega", globals: vega };

// And in Nova.
const nova = { styleTemplate: "nova" };

export const ControlsNova: Story = { ...Controls, name: "Controls, Nova", globals: nova };
export const DropdownMenuOpenNova: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Nova",
  globals: nova,
};
export const ContextMenuOpenNova: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Nova",
  globals: nova,
};
export const SelectOpenNova: Story = { ...SelectOpen, name: "Select list, Nova", globals: nova };
export const DialogOpenNova: Story = { ...DialogOpen, name: "Dialog, Nova", globals: nova };
export const SheetOpenNova: Story = { ...SheetOpen, name: "Sheet, Nova", globals: nova };
export const TooltipOpenNova: Story = { ...TooltipOpen, name: "Tooltip, Nova", globals: nova };
export const ToastShownNova: Story = { ...ToastShown, name: "Toast, Nova", globals: nova };

// And in Mira.
const mira = { styleTemplate: "mira" };

export const ControlsMira: Story = { ...Controls, name: "Controls, Mira", globals: mira };
export const DropdownMenuOpenMira: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Mira",
  globals: mira,
};
export const ContextMenuOpenMira: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Mira",
  globals: mira,
};
export const SelectOpenMira: Story = { ...SelectOpen, name: "Select list, Mira", globals: mira };
export const DialogOpenMira: Story = { ...DialogOpen, name: "Dialog, Mira", globals: mira };
export const SheetOpenMira: Story = { ...SheetOpen, name: "Sheet, Mira", globals: mira };
export const TooltipOpenMira: Story = { ...TooltipOpen, name: "Tooltip, Mira", globals: mira };
export const ToastShownMira: Story = { ...ToastShown, name: "Toast, Mira", globals: mira };

// And in Lyra.
const lyra = { styleTemplate: "lyra" };

export const ControlsLyra: Story = { ...Controls, name: "Controls, Lyra", globals: lyra };
export const DropdownMenuOpenLyra: Story = {
  ...DropdownMenuOpen,
  name: "Dropdown menu, Lyra",
  globals: lyra,
};
export const ContextMenuOpenLyra: Story = {
  ...ContextMenuOpen,
  name: "Context menu, Lyra",
  globals: lyra,
};
export const SelectOpenLyra: Story = { ...SelectOpen, name: "Select list, Lyra", globals: lyra };
export const DialogOpenLyra: Story = { ...DialogOpen, name: "Dialog, Lyra", globals: lyra };
export const SheetOpenLyra: Story = { ...SheetOpen, name: "Sheet, Lyra", globals: lyra };
export const TooltipOpenLyra: Story = { ...TooltipOpen, name: "Tooltip, Lyra", globals: lyra };
export const ToastShownLyra: Story = { ...ToastShown, name: "Toast, Lyra", globals: lyra };
