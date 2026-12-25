import { SelectPrompt } from "@clack/core";
import * as prompt from "@clack/prompts";
import type { PersonalWorkLayout } from "@nido/core";
import { choiceAnswer } from "../prompts/prompt-answers.js";
import { formatConfirmedOutput } from "./setup-format.js";
import { accent, active as activeStyle, canceled, secondary } from "./style.js";

export function renderStructureTree(
  layout: PersonalWorkLayout,
  nestPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const isWindows = platform === "win32";
  const sep = isWindows ? "\\" : "/";
  const label = isWindows ? "Folder structure:" : "Directory structure:";
  const displayPath = isWindows ? nestPath.replaceAll("/", "\\") : nestPath;

  const header = `│  ${label}\n│  ${activeStyle(displayPath)}`;

  if (layout === "shared") {
    const lines = [
      `├── projects${sep}          ${secondary("(active initiatives)")}`,
      `├── areas${sep}             ${secondary("(responsibilities)")}`,
      `├── resources${sep}         ${secondary("(knowledge & docs)")}`,
      `${secondary(`├── inbox${sep}             (Auto-added: temporary intake buffer to be organized)`)}`,
      `${secondary(`├── archive${sep}           (Auto-added: inactive & completed items)`)}`,
      `${secondary(`└── .nido${sep}             (System: workspace config & metadata)`)}`,
    ];
    return `${header}\n│  ${lines.join("\n│  ")}`;
  }

  const lines = [
    `├── personal${sep}`,
    `│   ├── projects${sep}      ${secondary("(active initiatives)")}`,
    `│   ├── areas${sep}         ${secondary("(responsibilities)")}`,
    `│   ├── resources${sep}     ${secondary("(knowledge & docs)")}`,
    `│   └── ${secondary(`archive${sep}       (Auto-added: completed personal items)`)}`,
    `├── work${sep}`,
    `│   ├── projects${sep}      ${secondary("(active initiatives)")}`,
    `│   ├── areas${sep}         ${secondary("(responsibilities)")}`,
    `│   ├── resources${sep}     ${secondary("(knowledge & docs)")}`,
    `│   └── ${secondary(`archive${sep}       (Auto-added: completed work items)`)}`,
    `${secondary(`├── inbox${sep}             (Auto-added: temporary intake buffer to be organized)`)}`,
    `${secondary(`├── archive${sep}           (Auto-added: inactive & completed items)`)}`,
    `${secondary(`└── .nido${sep}             (System: workspace config & metadata)`)}`,
  ];
  return `${header}\n│  ${lines.join("\n│  ")}`;
}

export function liveStructureSelectPrompt(opts: {
  nestPath: string;
}): Promise<PersonalWorkLayout | null> {
  const options = [
    { value: "shared" as const, label: "Shared", hint: "Single combined pool" },
    { value: "grouped" as const, label: "Grouped", hint: "Separate personal/ and work/ branches" },
  ];

  return new SelectPrompt({
    options,
    initialValue: "shared",
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const header = `${prompt.symbol(this.state)}  Select Personal + Work structure:\n`;

      if (isSubmit) {
        const selected = options.find((o) => o.value === this.value);
        return `${header}${formatConfirmedOutput(selected?.label ?? String(this.value))}`;
      }
      if (isCancel) {
        return `${header}  ${canceled(String(this.value ?? ""))}`;
      }

      const activeLayout = options[this.cursor]?.value ?? "shared";
      const tree = renderStructureTree(activeLayout, opts.nestPath);

      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";

      const radioList = options
        .map((opt, i) => {
          const active = i === this.cursor;
          const radio = active ? accent(prompt.S_RADIO_ACTIVE) : secondary(prompt.S_RADIO_INACTIVE);
          const label = active ? activeStyle(opt.label) : secondary(opt.label);
          const hint = secondary(`(${opt.hint})`);
          return `${radio} ${label}  ${hint}`;
        })
        .join("\n" + bar);

      return `${header}│\n${tree}\n│\n${bar}${radioList}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then((val) => choiceAnswer(val, options));
}
