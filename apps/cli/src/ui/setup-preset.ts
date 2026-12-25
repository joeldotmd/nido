import { SelectPrompt } from "@clack/core";
import * as prompt from "@clack/prompts";
import type { SetupMode } from "@nido/core";
import { choiceAnswer } from "../prompts/prompt-answers.js";
import { formatConfirmedOutput } from "./setup-format.js";
import { accent, active as activeStyle, border, canceled, heading, secondary } from "./style.js";

export function renderPresetComparisonTable(activeColIndex: number): string {
  type RowDef =
    | { type: "row"; data: readonly [string, string, string, string] }
    | { type: "sub"; text: string };

  const rows: readonly RowDef[] = [
    { type: "row", data: ["Projects (active initiatives)", "Yes", "Yes", "Edit"] },
    { type: "row", data: ["Areas (responsibilities)", "Yes", "Yes", "Edit"] },
    { type: "row", data: ["Resources (knowledge & docs)", "Yes", "Yes", "Edit"] },
    { type: "row", data: ["Daily journal log", "Yes", "No", "Edit"] },
    { type: "row", data: ["Planning modules", "All", "None", "Configure"] },
    { type: "sub", text: "  └─ Kanban, Roadmap, Agenda, Milestones, Timeline, Todo" },
    { type: "row", data: ["Starter Projects", "All", "None", "Configure"] },
    { type: "sub", text: "  └─ Software, Research, General, Lightweight" },
    { type: "row", data: ["Core (Inbox, Archive, .nido)", "Required", "Required", "Required"] },
  ];

  const headers: readonly [string, string, string, string] = [
    "Module",
    "Full",
    "Minimal",
    "Customize",
  ];
  const widths: readonly [number, number, number, number] = [33, 8, 9, 11];
  const totalInner = widths.reduce((a, b) => a + b, 0) + 3 * (widths.length - 1);

  const pad = (str: string, w: number) => {
    const visible = [...str].length;
    return str + " ".repeat(Math.max(0, w - visible));
  };
  const colorCol = (txt: string, colIdx: number) => {
    if (colIdx === activeColIndex) return activeStyle(txt);
    return secondary(txt);
  };

  const topBorder = `┌─${"─".repeat(widths[0])}─┬─${"─".repeat(widths[1])}─┬─${"─".repeat(widths[2])}─┬─${"─".repeat(widths[3])}─┐`;
  const midBorder = `├─${"─".repeat(widths[0])}─┼─${"─".repeat(widths[1])}─┼─${"─".repeat(widths[2])}─┼─${"─".repeat(widths[3])}─┤`;
  const botBorder = `└─${"─".repeat(widths[0])}─┴─${"─".repeat(widths[1])}─┴─${"─".repeat(widths[2])}─┴─${"─".repeat(widths[3])}─┘`;

  const headerLine = `│ ${heading(pad(headers[0], widths[0]))} │ ${colorCol(pad(headers[1], widths[1]), 0)} │ ${colorCol(pad(headers[2], widths[2]), 1)} │ ${colorCol(pad(headers[3], widths[3]), 2)} │`;

  const body = rows
    .map((r) => {
      if (r.type === "sub") {
        return `│ ${secondary(pad(r.text, totalInner))} │`;
      }
      const col0 = pad(r.data[0], widths[0]);
      const col1 = colorCol(pad(r.data[1], widths[1]), 0);
      const col2 = colorCol(pad(r.data[2], widths[2]), 1);
      const col3 = colorCol(pad(r.data[3], widths[3]), 2);
      return `│ ${col0} │ ${col1} │ ${col2} │ ${col3} │`;
    })
    .join("\n│  ");

  return `│  ${border(topBorder)}\n│  ${headerLine}\n│  ${border(midBorder)}\n│  ${body}\n│  ${border(botBorder)}`;
}

export function livePresetSelectPrompt(): Promise<SetupMode | null> {
  const options = [
    { value: "full" as const, label: "Full" },
    { value: "minimal" as const, label: "Minimal" },
    { value: "customize" as const, label: "Customize" },
  ];

  return new SelectPrompt({
    options,
    initialValue: "full",
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const header = `${prompt.symbol(this.state)}  Select setup preset:\n`;

      if (isSubmit) {
        const selected = options.find((o) => o.value === this.value);
        return `${header}${formatConfirmedOutput(selected?.label ?? String(this.value))}`;
      }
      if (isCancel) {
        return `${header}  ${canceled(String(this.value ?? ""))}`;
      }

      const table = renderPresetComparisonTable(this.cursor);
      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";

      const radioList = options
        .map((opt, i) => {
          const active = i === this.cursor;
          const radio = active ? accent(prompt.S_RADIO_ACTIVE) : secondary(prompt.S_RADIO_INACTIVE);
          const label = active ? activeStyle(opt.label) : secondary(opt.label);
          return `${radio} ${label}`;
        })
        .join("\n" + bar);

      return `${header}│\n${table}\n│\n${bar}${radioList}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then((val) => choiceAnswer(val, options));
}
