import { MultiSelectPrompt } from "@clack/core";
import * as prompt from "@clack/prompts";
import type {
  ModuleSelection,
  NestPurpose,
  PersonalWorkLayout,
  PlanningTemplateSubtype,
  ProjectTemplateSubtype,
} from "@nido/core";
import { selectedStrings } from "../prompts/prompt-answers.js";
import { formatConfirmedOutput } from "./setup-format.js";
import {
  active as activeStyle,
  border,
  canceled,
  heading,
  secondary,
  secondaryHeading,
  success,
} from "./style.js";

export type CustomizeSelectionResult = {
  nestModules?: ModuleSelection;
  branchModules?: { personal: ModuleSelection; work: ModuleSelection };
  journal: boolean;
  planningTemplates: PlanningTemplateSubtype[];
  exampleProjects: ProjectTemplateSubtype[];
};

export type CustomizeTableItem = {
  value: string;
  label: string;
  treePrefix?: string;
  disabled?: boolean;
  isHeader?: boolean;
  isCore?: boolean;
};

export function renderCustomizeTable(opts: {
  items: readonly CustomizeTableItem[];
  selectedKeys: readonly string[];
  cursor: number;
}): string {
  const col1Width = 48;
  const col2Width = 12;

  const topBorder = `┌─${"─".repeat(col1Width)}─┬─${"─".repeat(col2Width)}─┐`;
  const midBorder = `├─${"─".repeat(col1Width)}─┼─${"─".repeat(col2Width)}─┤`;
  const botBorder = `└─${"─".repeat(col1Width)}─┴─${"─".repeat(col2Width)}─┘`;

  const pad = (str: string, w: number) => {
    const visible = [...str].length;
    return str + " ".repeat(Math.max(0, w - visible));
  };

  const selectableItems = opts.items.filter((it) => !it.disabled && it.value !== "__all__");
  const allSelected =
    selectableItems.length > 0 &&
    selectableItems.every((it) => opts.selectedKeys.includes(it.value));

  const tableHeader = `│ ${heading(pad("Module", col1Width))} │ ${heading(pad("Status", col2Width))} │`;

  const body = opts.items
    .map((item, i) => {
      const isActive = i === opts.cursor;
      let check = "";
      let statusText = "";

      if (item.value === "__all__") {
        check = allSelected ? "[◼] " : "[ ] ";
        statusText = "";
      } else if (item.isHeader) {
        check = "";
        statusText = "";
      } else if (item.isCore) {
        check = "[✓] ";
        statusText = "✓ Yes";
      } else {
        const isSelected = opts.selectedKeys.includes(item.value);
        check = isSelected ? "[◼] " : "[ ] ";
        statusText = isSelected ? "✓ Yes" : "— No";
      }

      const rawLabel = (item.treePrefix ?? "") + check + item.label;

      const styledLabel = isActive
        ? activeStyle(pad(rawLabel, col1Width))
        : item.isHeader
          ? secondaryHeading(pad(rawLabel, col1Width))
          : pad(rawLabel, col1Width);

      let styledStatus = "";
      if (statusText === "✓ Yes") {
        styledStatus = isActive
          ? activeStyle(pad(statusText, col2Width))
          : success(pad(statusText, col2Width));
      } else if (statusText === "— No") {
        styledStatus = isActive
          ? activeStyle(pad(statusText, col2Width))
          : secondary(pad(statusText, col2Width));
      } else {
        styledStatus = pad("", col2Width);
      }

      return `│ ${styledLabel} │ ${styledStatus} │`;
    })
    .join("\n│  ");

  return `│  ${border(topBorder)}\n│  ${tableHeader}\n│  ${border(midBorder)}\n│  ${body}\n│  ${border(botBorder)}`;
}

export function parseCustomizeSelections(
  selectedKeys: string[],
  isGrouped: boolean,
): CustomizeSelectionResult {
  const has = (k: string) => selectedKeys.includes(k);

  const planningTemplates: PlanningTemplateSubtype[] = (
    ["kanban", "roadmap", "agenda", "milestones", "timeline", "todo"] as const
  ).filter((sub) => has(`planning:${sub}`));

  const exampleProjects: ProjectTemplateSubtype[] = (
    ["software", "research", "general", "lightweight"] as const
  ).filter((sub) => has(`starter:${sub}`));

  const journal = has("journal");

  if (isGrouped) {
    return {
      branchModules: {
        personal: {
          projects: has("personal:projects"),
          areas: has("personal:areas"),
          resources: has("personal:resources"),
        },
        work: {
          projects: has("work:projects"),
          areas: has("work:areas"),
          resources: has("work:resources"),
        },
      },
      journal,
      planningTemplates,
      exampleProjects,
    };
  }

  return {
    nestModules: {
      projects: has("projects"),
      areas: has("areas"),
      resources: has("resources"),
    },
    journal,
    planningTemplates,
    exampleProjects,
  };
}

export function liveCustomizeTablePrompt(opts: {
  purpose: NestPurpose;
  layout?: PersonalWorkLayout;
}): Promise<CustomizeSelectionResult | null> {
  const isGrouped = opts.purpose === "personal-work" && opts.layout === "grouped";

  const items: readonly CustomizeTableItem[] = isGrouped
    ? [
        { value: "__all__", label: "Select / deselect all" },
        {
          value: "__h_personal__",
          label: "Personal branch modules:",
          disabled: true,
          isHeader: true,
        },
        { value: "personal:projects", label: "Projects (active initiatives)", treePrefix: "  ├─ " },
        { value: "personal:areas", label: "Areas (responsibilities)", treePrefix: "  ├─ " },
        { value: "personal:resources", label: "Resources (knowledge & docs)", treePrefix: "  └─ " },
        { value: "__h_work__", label: "Work branch modules:", disabled: true, isHeader: true },
        { value: "work:projects", label: "Projects (active initiatives)", treePrefix: "  ├─ " },
        { value: "work:areas", label: "Areas (responsibilities)", treePrefix: "  ├─ " },
        { value: "work:resources", label: "Resources (knowledge & docs)", treePrefix: "  └─ " },
        { value: "journal", label: "Daily journal log" },
        { value: "__h_planning__", label: "Planning boards:", disabled: true, isHeader: true },
        { value: "planning:kanban", label: "Kanban (task board)", treePrefix: "  ├─ " },
        { value: "planning:roadmap", label: "Roadmap (high-level)", treePrefix: "  ├─ " },
        { value: "planning:agenda", label: "Agenda (meetings)", treePrefix: "  ├─ " },
        { value: "planning:milestones", label: "Milestones (goals)", treePrefix: "  ├─ " },
        { value: "planning:timeline", label: "Timeline (schedule)", treePrefix: "  ├─ " },
        { value: "planning:todo", label: "Todo (checklists)", treePrefix: "  └─ " },
        { value: "__h_starter__", label: "Starter Projects:", disabled: true, isHeader: true },
        { value: "starter:software", label: "Software Project", treePrefix: "  ├─ " },
        { value: "starter:research", label: "Research Project", treePrefix: "  ├─ " },
        { value: "starter:general", label: "General Project", treePrefix: "  ├─ " },
        { value: "starter:lightweight", label: "Lightweight Project", treePrefix: "  └─ " },
        { value: "__core__", label: "Core (Inbox, Archive, .nido)", disabled: true, isCore: true },
      ]
    : [
        { value: "__all__", label: "Select / deselect all" },
        { value: "projects", label: "Projects (active initiatives)" },
        { value: "areas", label: "Areas (responsibilities)" },
        { value: "resources", label: "Resources (knowledge & docs)" },
        { value: "journal", label: "Daily journal log" },
        { value: "__h_planning__", label: "Planning boards:", disabled: true, isHeader: true },
        { value: "planning:kanban", label: "Kanban (task board)", treePrefix: "  ├─ " },
        { value: "planning:roadmap", label: "Roadmap (high-level)", treePrefix: "  ├─ " },
        { value: "planning:agenda", label: "Agenda (meetings)", treePrefix: "  ├─ " },
        { value: "planning:milestones", label: "Milestones (goals)", treePrefix: "  ├─ " },
        { value: "planning:timeline", label: "Timeline (schedule)", treePrefix: "  ├─ " },
        { value: "planning:todo", label: "Todo (checklists)", treePrefix: "  └─ " },
        { value: "__h_starter__", label: "Starter Projects:", disabled: true, isHeader: true },
        { value: "starter:software", label: "Software Project", treePrefix: "  ├─ " },
        { value: "starter:research", label: "Research Project", treePrefix: "  ├─ " },
        { value: "starter:general", label: "General Project", treePrefix: "  ├─ " },
        { value: "starter:lightweight", label: "Lightweight Project", treePrefix: "  └─ " },
        { value: "__core__", label: "Core (Inbox, Archive, .nido)", disabled: true, isCore: true },
      ];

  const selectableValues = items
    .filter((it) => !it.disabled && it.value !== "__all__")
    .map((it) => it.value);

  const customPrompt = new MultiSelectPrompt<{
    value: string;
    label: string;
    disabled?: boolean;
  }>({
    options: items.map((it) => ({
      value: it.value,
      label: it.label,
      disabled: it.disabled,
    })),
    initialValues: [...selectableValues],
    required: false,
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const header = `${prompt.symbol(this.state)}  Customize workspace modules:\n`;

      if (isSubmit) {
        return `${header}${formatConfirmedOutput("Custom configuration")}`;
      }
      if (isCancel) {
        return `${header}  ${canceled("Canceled")}`;
      }

      const selectedKeys = selectedStrings(this.value);
      const table = renderCustomizeTable({
        items,
        selectedKeys,
        cursor: this.cursor,
      });

      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";
      const hint = secondary("(Press <space> to toggle, <a> to toggle all, <enter> to confirm)");

      return `${header}│\n${table}\n│\n${bar}${hint}\n${barEnd}\n`;
    },
  });

  function getPromptValues(): string[] {
    return selectedStrings(customPrompt.value);
  }

  customPrompt.on("cursor", (action) => {
    if (action === "space") {
      const activeOption = items[customPrompt.cursor];
      if (activeOption?.value === "__all__") {
        const allSelected = selectableValues.every((k) => getPromptValues().includes(k));
        customPrompt.value = allSelected ? [] : [...selectableValues];
      }
    }
  });

  customPrompt.on("key", (_key, info) => {
    if (info.name === "a") {
      customPrompt.value = getPromptValues().filter((v) => v !== "__all__");
    }
  });

  return customPrompt.prompt().then((val) => {
    if (prompt.isCancel(val)) return null;
    return parseCustomizeSelections(selectedStrings(val), isGrouped);
  });
}
