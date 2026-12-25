import { ConfirmPrompt, SelectPrompt, TextPrompt } from "@clack/core";
import * as prompt from "@clack/prompts";
import type { Option } from "@clack/prompts";
import { join } from "node:path";
import {
  beginSetup,
  normalizeHomeBasePath,
  normalizeHomePath,
  slugifyNestName,
  type ModuleSelection,
  type NestPurpose,
  type PersonalWorkLayout,
  type PlanningTemplateSubtype,
  type ProjectTemplateSubtype,
  type SetupCustomization,
  type SetupDraft,
  type SetupFileSystem,
  type SetupMode,
} from "@nido/core";
import { livePresetSelectPrompt } from "../ui/setup-preset.js";
import { liveCustomizeTablePrompt, type CustomizeSelectionResult } from "../ui/setup-customize.js";
import { choiceAnswer, choicesAnswer, textAnswer } from "./prompt-answers.js";
import { liveStructureSelectPrompt } from "../ui/setup-structure.js";
import { formatConfirmedOutput, formatDisplayPath } from "../ui/setup-format.js";
import {
  accent,
  active as activeStyle,
  canceled,
  path,
  secondary,
  success,
  warning,
} from "../ui/style.js";

export { formatConfirmedOutput, formatDisplayPath };

export function computeHomePreview(input: string): string {
  return normalizeHomeBasePath(input.trim() || "~/").homePath;
}

/** Where a Nest would go: under `homePath` when it's an existing Home, otherwise under `<homeBasePath>/nido`. */
export function computeNestPreview(
  nestName: string,
  homeBasePath: string,
  existingHomePath?: string,
): string {
  const { homePath } = existingHomePath
    ? normalizeHomePath(existingHomePath)
    : normalizeHomeBasePath(homeBasePath.trim() || "~/");
  const slug = slugifyNestName(nestName.trim()) || "nest";
  return join(homePath, "nests", slug);
}

export function livePathPrompt(opts: {
  message: string;
  initialValue?: string;
  placeholder?: string;
}): Promise<string | null> {
  return new TextPrompt({
    initialValue: opts.initialValue ?? "~/",
    placeholder: opts.placeholder ?? "~/",
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const currentInput = (this.value || this.userInput || opts.initialValue || "~/").trim();
      const preview = formatDisplayPath(computeHomePreview(currentInput));
      const previewText = secondary(`  → ${preview}`);

      const header = `${prompt.symbol(this.state)}  ${opts.message}\n`;

      if (isSubmit) {
        return `${header}${formatConfirmedOutput(preview)}`;
      }
      if (isCancel) {
        return `${header}  ${canceled(this.value || "")}`;
      }

      const inputDisplay = this.userInput
        ? this.userInputWithCursor
        : secondary(opts.initialValue ?? "~/");
      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";

      if (this.error) {
        return `${header}${bar}${inputDisplay}   ${previewText}\n${prompt.S_BAR_END}  ${warning(this.error)}\n`;
      }

      return `${header}${bar}${inputDisplay}   ${previewText}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then(textAnswer);
}

export function liveNestPrompt(opts: {
  message: string;
  initialValue?: string;
  placeholder?: string;
  homeBasePath: string;
  homePath?: string;
}): Promise<string | null> {
  return new TextPrompt({
    initialValue: opts.initialValue ?? "nest",
    placeholder: opts.placeholder ?? opts.initialValue ?? "nest",
    validate(val) {
      const v = (val || opts.initialValue || "").trim();
      if (!v) return "Nest name is required";
      if (!slugifyNestName(v)) return "Nest name must contain alphanumeric characters";
    },
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const currentInput = (this.value || this.userInput || opts.initialValue || "nest").trim();
      const preview = formatDisplayPath(
        computeNestPreview(currentInput, opts.homeBasePath, opts.homePath),
      );
      const previewText = secondary(`  → ${preview}`);

      const header = `${prompt.symbol(this.state)}  ${opts.message}\n`;

      if (isSubmit) {
        const submittedName = (this.value || opts.initialValue || "").trim();
        return `${header}${formatConfirmedOutput(`${submittedName} (${preview})`)}`;
      }
      if (isCancel) {
        return `${header}  ${canceled(this.value || "")}`;
      }

      const inputDisplay = this.userInput
        ? this.userInputWithCursor
        : secondary(opts.initialValue ?? "nest");
      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";

      if (this.error) {
        return `${header}${bar}${inputDisplay}   ${previewText}\n${prompt.S_BAR_END}  ${warning(this.error)}\n`;
      }

      return `${header}${bar}${inputDisplay}   ${previewText}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then(textAnswer);
}

export function liveSelectPrompt<T extends string>(opts: {
  message: string;
  options: readonly { value: T; label: string; hint?: string }[];
  initialValue?: T;
}): Promise<T | null> {
  return new SelectPrompt<{ value: T; label: string; hint?: string }>({
    options: [...opts.options],
    initialValue: opts.initialValue ?? opts.options[0]?.value,
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const header = `${prompt.symbol(this.state)}  ${opts.message}\n`;

      if (isSubmit) {
        const selected = opts.options.find((o) => o.value === this.value);
        return `${header}${formatConfirmedOutput(selected?.label ?? String(this.value))}`;
      }
      if (isCancel) {
        const selected = opts.options.find((o) => o.value === this.value);
        return `${header}  ${canceled(selected?.label ?? String(this.value ?? ""))}`;
      }

      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";

      const radioList = opts.options
        .map((opt, i) => {
          const active = i === this.cursor;
          const radio = active ? accent(prompt.S_RADIO_ACTIVE) : secondary(prompt.S_RADIO_INACTIVE);
          const label = active ? activeStyle(opt.label) : secondary(opt.label);
          const hint = opt.hint ? secondary(` (${opt.hint})`) : "";
          return `${radio} ${label}${hint}`;
        })
        .join("\n" + bar);

      return `${header}${bar}${radioList}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then((val) => choiceAnswer(val, opts.options));
}

export function liveConfirmPrompt(opts: {
  message: string;
  initialValue?: boolean;
}): Promise<boolean | null> {
  const active = "Yes";
  const inactive = "No";
  return new ConfirmPrompt({
    active,
    inactive,
    initialValue: opts.initialValue ?? true,
    render() {
      const isSubmit = this.state === "submit";
      const isCancel = this.state === "cancel";
      const header = `${prompt.symbol(this.state)}  ${opts.message}\n`;

      if (isSubmit) {
        return `${header}${formatConfirmedOutput(this.value ? active : inactive)}`;
      }
      if (isCancel) {
        return `${header}  ${canceled(this.value ? active : inactive)}`;
      }

      const bar = prompt.S_BAR + "  ";
      const barEnd = prompt.S_BAR_END + "  ";
      const valueDisplay = `${this.value ? success(prompt.S_RADIO_ACTIVE) : secondary(prompt.S_RADIO_INACTIVE)} ${this.value ? active : secondary(active)} ${secondary("/")} ${!this.value ? success(prompt.S_RADIO_ACTIVE) : secondary(prompt.S_RADIO_INACTIVE)} ${!this.value ? inactive : secondary(inactive)}`;

      return `${header}${bar}${valueDisplay}\n${barEnd}\n`;
    },
  })
    .prompt()
    .then((val) => (prompt.isCancel(val) ? null : Boolean(val)));
}

export type SetupPromptPort = {
  text(message: string, initialValue: string): Promise<string | null>;
  pathText?(message: string, initialValue: string): Promise<string | null>;
  nestText?(
    message: string,
    initialValue: string,
    homeBasePath: string,
    homePath?: string,
  ): Promise<string | null>;
  structureSelect?(opts: { nestPath: string }): Promise<PersonalWorkLayout | null>;
  presetSelect?(): Promise<SetupMode | null>;
  customizeTable?(opts: {
    purpose: NestPurpose;
    layout?: PersonalWorkLayout;
  }): Promise<CustomizeSelectionResult | null>;
  select<T extends string>(
    message: string,
    options: readonly { value: T; label: string; hint?: string }[],
  ): Promise<T | null>;
  multiselect<T extends string>(
    message: string,
    options: readonly Option<T>[],
    initial?: readonly T[],
  ): Promise<T[] | null>;
  confirm(message: string, initialValue?: boolean): Promise<boolean | null>;
};

/** `nido setup` flags for when the saved Home can't be found. */
export type SetupOptions = {
  /** "Find my Home": use this existing Home, which must be a Nido Home. */
  home?: string;
  /** "Create a new Home": only together with `yes`. */
  newHome?: boolean;
  yes?: boolean;
};

export type SetupCommandDeps = {
  prompts: SetupPromptPort;
  print(line: string): void;
  fs?: SetupFileSystem;
  installDaemon?(homePath: string): Promise<void>;
  /** Where setup saves the Home location. Tests leave it out, so they never touch the real one. */
  homeLocatorPath?: string;
  /** False or left out: where setup would have to choose for the user, it stops instead. */
  interactive?: boolean;
  options?: SetupOptions;
};

/** Setup reached a question in a run without a terminal; it stops with failure instead. */
export class SetupNeedsTerminalError extends Error {
  constructor(readonly question: string) {
    super(`Unable to ask "${question}" without a terminal.`);
    this.name = "SetupNeedsTerminalError";
  }
}

/** The prompt port for a run without a terminal: every question throws `SetupNeedsTerminalError`. */
export function createNoTerminalPromptPort(): SetupPromptPort {
  const refuse = (question: string): never => {
    throw new SetupNeedsTerminalError(question);
  };
  return {
    text: async (message) => refuse(message),
    select: async (message) => refuse(message),
    multiselect: async (message) => refuse(message),
    confirm: async (message) => refuse(message),
  };
}

export function createClackPromptPort(): SetupPromptPort {
  return {
    async text(message: string, initialValue: string) {
      const res = await prompt.text({ message, initialValue, placeholder: initialValue });
      return prompt.isCancel(res) ? null : String(res);
    },
    async pathText(message: string, initialValue: string) {
      return livePathPrompt({ message, initialValue });
    },
    async nestText(message: string, initialValue: string, homeBasePath: string, homePath?: string) {
      return liveNestPrompt({ message, initialValue, homeBasePath, homePath });
    },
    async structureSelect(opts) {
      return liveStructureSelectPrompt(opts);
    },
    async presetSelect() {
      return livePresetSelectPrompt();
    },
    async customizeTable(opts) {
      return liveCustomizeTablePrompt(opts);
    },
    async select<T extends string>(
      message: string,
      options: readonly { value: T; label: string; hint?: string }[],
    ) {
      return liveSelectPrompt({ message, options });
    },
    async multiselect<T extends string>(
      message: string,
      options: readonly Option<T>[],
      initial?: readonly T[],
    ) {
      const res = await prompt.multiselect<T>({
        message,
        options: [...options],
        initialValues: initial ? [...initial] : undefined,
        required: false,
      });
      return choicesAnswer<T>(res, options);
    },
    async confirm(message: string, initialValue = true) {
      return liveConfirmPrompt({ message, initialValue });
    },
  };
}

/** With `savedHomePath`, setup works in that Home and never asks for another one. */
export async function collectSetupDraft(
  deps: SetupCommandDeps,
  savedHomePath?: string,
): Promise<SetupDraft | null> {
  const draft = beginSetup();

  // Q1: Home Base Location (defaults to "~/"; Core derives <base>/nido)
  const homePromptFn = deps.prompts.pathText
    ? deps.prompts.pathText.bind(deps.prompts)
    : deps.prompts.text.bind(deps.prompts);
  if (savedHomePath) deps.print(`Using your Nido Home: ${path(formatDisplayPath(savedHomePath))}`);
  // With a saved Home, the draft's `homePath` decides where setup works; `homeBasePath` only feeds the prompts.
  const homeBasePath =
    savedHomePath ?? (await homePromptFn("Where should your Nido Home directory live?", "~/"));
  if (homeBasePath === null) return null;

  // Q2: Nest Display Name
  const nestPromptFn = deps.prompts.nestText
    ? deps.prompts.nestText.bind(deps.prompts)
    : (msg: string, init: string, _home: string, _homePath?: string) =>
        deps.prompts.text(msg, init);
  const displayName = await nestPromptFn(
    "What should we name your first Nest?",
    draft.nest.displayName,
    homeBasePath,
    savedHomePath,
  );
  if (displayName === null) return null;

  // Q3: Nest Purpose
  const purpose = await deps.prompts.select<NestPurpose>("Select Nest purpose:", [
    { value: "personal", label: "Personal", hint: "Single personal workspace" },
    { value: "work", label: "Work", hint: "Single professional workspace" },
    {
      value: "personal-work",
      label: "Personal + Work",
      hint: "Combined personal and work contexts",
    },
  ]);
  if (purpose === null) return null;

  // Q4: Layout (only for personal-work)
  let layout: PersonalWorkLayout | undefined;
  if (purpose === "personal-work") {
    const nestPath = formatDisplayPath(
      computeNestPreview(displayName, homeBasePath, savedHomePath),
    );
    const chosenLayout = deps.prompts.structureSelect
      ? await deps.prompts.structureSelect({ nestPath })
      : await deps.prompts.select<PersonalWorkLayout>("Select Personal + Work structure:", [
          {
            value: "shared",
            label: "Shared",
            hint: "Single combined Projects/Areas/Resources pool",
          },
          {
            value: "grouped",
            label: "Grouped",
            hint: "Separate personal/ and work/ branch directories",
          },
        ]);
    if (chosenLayout === null) return null;
    layout = chosenLayout;
  }

  // Q5: Setup Mode (Full is default first, then Minimal, then Customize)
  const presetPromptFn = deps.prompts.presetSelect
    ? deps.prompts.presetSelect.bind(deps.prompts)
    : () =>
        deps.prompts.select<SetupMode>("Select setup preset:", [
          { value: "full", label: "Full" },
          { value: "minimal", label: "Minimal" },
          { value: "customize", label: "Customize" },
        ]);

  const mode = await presetPromptFn();
  if (mode === null) return null;

  // Q6: Customization details (only for customize mode)
  let customization: SetupCustomization | undefined;
  if (mode === "customize") {
    if (deps.prompts.customizeTable) {
      const tableResult = await deps.prompts.customizeTable({ purpose, layout });
      if (tableResult === null) return null;
      customization = {
        nestModules: tableResult.nestModules,
        branchModules: tableResult.branchModules,
        journal: tableResult.journal,
        planningTemplates: tableResult.planningTemplates,
        exampleProjects: tableResult.exampleProjects,
      };
    } else {
      const toModuleSelection = (selected: string[]): ModuleSelection => ({
        projects: selected.includes("projects"),
        areas: selected.includes("areas"),
        resources: selected.includes("resources"),
      });

      const parOptions = [
        { value: "projects", label: "Projects", hint: "Active initiatives with deadlines" },
        { value: "areas", label: "Areas", hint: "Long-term spheres of responsibility" },
        { value: "resources", label: "Resources", hint: "Reference materials, docs, and assets" },
      ];

      let nestModules: ModuleSelection | undefined;
      let branchModules: { personal: ModuleSelection; work: ModuleSelection } | undefined;

      if (purpose === "personal-work" && layout === "grouped") {
        const personalSelected = await deps.prompts.multiselect(
          "Select modules for Personal branch:",
          parOptions,
          ["projects", "areas", "resources"],
        );
        if (personalSelected === null) return null;

        const workSelected = await deps.prompts.multiselect(
          "Select modules for Work branch:",
          parOptions,
          ["projects", "areas", "resources"],
        );
        if (workSelected === null) return null;

        branchModules = {
          personal: toModuleSelection(personalSelected),
          work: toModuleSelection(workSelected),
        };
      } else {
        const modulesSelected = await deps.prompts.multiselect(
          "Select Nest modules to enable:",
          parOptions,
          ["projects", "areas", "resources"],
        );
        if (modulesSelected === null) return null;
        nestModules = toModuleSelection(modulesSelected);
      }

      const journal = await deps.prompts.confirm("Enable daily Journal log?", true);
      if (journal === null) return null;

      const planningTemplates = await deps.prompts.multiselect<PlanningTemplateSubtype>(
        "Select planning templates to include:",
        [
          { value: "kanban", label: "Kanban board" },
          { value: "roadmap", label: "Roadmap" },
          { value: "agenda", label: "Agenda" },
          { value: "milestones", label: "Milestones" },
          { value: "timeline", label: "Timeline" },
          { value: "todo", label: "Todo" },
        ],
        ["kanban", "roadmap", "agenda", "milestones", "timeline", "todo"],
      );
      if (planningTemplates === null) return null;

      const exampleProjects = await deps.prompts.multiselect<ProjectTemplateSubtype>(
        "Select starter project templates to include:",
        [
          { value: "software", label: "Software Project" },
          { value: "research", label: "Research Project" },
          { value: "general", label: "General Project" },
          { value: "lightweight", label: "Lightweight Project" },
        ],
        ["software", "research", "general", "lightweight"],
      );
      if (exampleProjects === null) return null;

      customization = {
        nestModules,
        branchModules,
        journal,
        planningTemplates,
        exampleProjects,
      };
    }
  }

  return {
    homeBasePath,
    ...(savedHomePath ? { homePath: savedHomePath } : {}),
    nest: {
      displayName,
      purpose,
      layout,
    },
    mode,
    customization,
  };
}
