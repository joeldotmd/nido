import * as prompt from "@clack/prompts";
import { resolve } from "node:path";
import {
  adoptNest,
  createId,
  requireHomePath,
  unregisterNest,
  type AdoptFolderPlan,
  type NestPurpose,
} from "@nido/core";
import { danger, path as pathStyle, secondary, success, warning } from "../ui/style.js";

export type AdoptCliOptions = { name?: string; purpose?: string; slug?: string; dryRun?: boolean };
export type UnregisterCliOptions = { dryRun?: boolean };

/** The Home's list of Nests is an area: `nido nest <action>`. */
export const NEST_ACTIONS = ["adopt", "unregister"] as const;

export type NestsCommandDeps = {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  /** The calling account's ID, or null where the system has none, as on Windows. */
  callerId: number | null;
  /** Whether a person is at a terminal, who can type a confirmation. */
  interactive: boolean;
  /** Asks the person to type something; null when they cancel. */
  ask?(message: string): Promise<string | null>;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
  platform?: NodeJS.Platform;
};

const PURPOSES: readonly NestPurpose[] = ["personal", "work", "personal-work"];

const OWNER_ONLY_LINE = "A real run would be refused: only the Home's owner account can do this.";

function field(label: string, value: string): string {
  return `  ${secondary(`${label}:`.padEnd(10))}${value}`;
}

async function askTyped(deps: NestsCommandDeps, message: string): Promise<string | null> {
  if (deps.ask) return deps.ask(message);
  const answer = await prompt.text({ message });
  return prompt.isCancel(answer) ? null : String(answer);
}

function fail(deps: NestsCommandDeps, message: string): void {
  deps.printError(danger(message));
  deps.setExitCode(1);
}

/** The given flags a kept `nest.json` overrides, one line each. */
function unappliedFlags(plan: AdoptFolderPlan, options: AdoptCliOptions): string[] {
  if (!plan.keptNestJson) return [];
  const lines: string[] = [];
  if (options.name !== undefined && options.name !== plan.nest.displayName) {
    lines.push(`Keeps the existing name "${plan.nest.displayName}"; \`--name\` isn't applied.`);
  }
  if (options.purpose !== undefined && options.purpose !== plan.nest.purpose) {
    lines.push(`Keeps the existing purpose "${plan.nest.purpose}"; \`--purpose\` isn't applied.`);
  }
  return lines;
}

function printAdoptPlan(
  plan: AdoptFolderPlan,
  slug: string,
  options: AdoptCliOptions,
  deps: NestsCommandDeps,
): void {
  deps.print(`Adopting ${pathStyle(plan.folder)} as a Nest`);
  deps.print(field("Name", plan.nest.displayName));
  deps.print(field("Slug", slug));
  deps.print(field("Purpose", plan.nest.purpose));
  deps.print(field("ID", plan.nest.id));
  deps.print("Writes:");
  for (const write of plan.writes) {
    deps.print(`  ${pathStyle(write.kind === "folder" ? `${write.path}/` : write.path)}`);
  }
  deps.print(
    `  ${pathStyle(".nido/home.json")} in the Home: adds ${slug} (${pathStyle(`nests/${slug}`)})`,
  );
  if (plan.keptNestJson) {
    deps.print(secondary(`Keeps its \`.nido/nest.json\`: the folder was a Nest already.`));
    for (const line of unappliedFlags(plan, options)) deps.print(warning(line));
  }
  for (const name of ["inbox", "archive"] as const) {
    const folder = plan.topFolders[name];
    if (folder.exists) deps.print(secondary(`Uses \`${folder.name}/\`, which is there already.`));
  }
  if (plan.repository) deps.print(secondary("The folder is a Git repository."));
  if (plan.nestedRepositories.length > 0) {
    const list = plan.nestedRepositories.map((path) => `\`${path}\``).join(", ");
    deps.print(secondary(`Git repositories inside it: ${list}.`));
  }
  if (plan.syncthing) deps.print(secondary("Syncthing syncs the folder (it holds `.stfolder`)."));
}

/** How to run the same `adopt` again, for the message without a terminal. */
function adoptCommand(folder: string, options: AdoptCliOptions): string {
  const flags = [
    options.name !== undefined ? ` --name ${JSON.stringify(options.name)}` : "",
    options.purpose !== undefined ? ` --purpose ${options.purpose}` : "",
    options.slug !== undefined ? ` --slug ${options.slug}` : "",
  ].join("");
  return `nido nest adopt ${folder}${flags}`;
}

/**
 * Runs `nido nest adopt [folder]`: shows what it would write, then asks the person to type the Nest's
 * slug before writing. `--dry-run` stops after showing, for any account. Without a terminal, it
 * says what to run instead. Core's `adoptNest` makes every check, and refuses an account that
 * doesn't own the Home.
 */
export async function runAdoptCommand(
  folderArgument: string | undefined,
  options: AdoptCliOptions,
  deps: NestsCommandDeps,
): Promise<void> {
  const folder = resolve(deps.cwd, folderArgument ?? ".");
  try {
    if (options.purpose !== undefined && !PURPOSES.includes(options.purpose as NestPurpose)) {
      fail(
        deps,
        `Invalid --purpose value "${options.purpose}". Use personal, work, or personal-work.`,
      );
      return;
    }
    const homePath = await requireHomePath({ env: deps.env });
    const id = createId();
    const request = {
      homePath,
      folder,
      callerId: deps.callerId,
      idFactory: () => id,
      ...(deps.platform && { platform: deps.platform }),
      ...(options.name !== undefined && { displayName: options.name }),
      ...(options.purpose !== undefined && { purpose: options.purpose as NestPurpose }),
      ...(options.slug !== undefined && { slug: options.slug }),
    };
    const preview = await adoptNest({ ...request, dryRun: true });
    if (preview.refusal && !options.dryRun) {
      fail(deps, preview.refusal);
      return;
    }
    if (preview.refusal) deps.print(warning(OWNER_ONLY_LINE));
    printAdoptPlan(preview.plan, preview.entry.slug, options, deps);
    if (options.dryRun) {
      deps.print("");
      deps.print(secondary("Dry run: nothing was written."));
      return;
    }
    if (!deps.interactive) {
      fail(
        deps,
        `Unable to adopt \`${folder}\`: this needs your confirmation. Run \`${adoptCommand(folder, options)}\` in a terminal.`,
      );
      return;
    }
    const slug = preview.entry.slug;
    const typed = await askTyped(deps, `Type the Nest's slug, ${slug}, to adopt it`);
    if (typed === null || typed.trim() !== slug) {
      fail(deps, `Nothing was written: that isn't the Nest's slug, \`${slug}\`.`);
      return;
    }
    const result = await adoptNest(request);
    deps.print("");
    deps.print(success(`Adopted ${pathStyle(folder)} as the Nest ${result.entry.slug}.`));
    for (const line of unappliedFlags(result.plan, options)) deps.print(warning(line));
  } catch (error) {
    fail(deps, error instanceof Error ? error.message : String(error));
  }
}

/**
 * Require an explicit Nest name even inside a Nest. Preview the change and ask the user to type
 * the slug before removing the Nest from the Home's list. No files are deleted.
 */
export async function runUnregisterCommand(
  name: string,
  options: UnregisterCliOptions,
  deps: NestsCommandDeps,
): Promise<void> {
  const slug = name.toLowerCase();
  try {
    const homePath = await requireHomePath({ env: deps.env });
    const request = {
      homePath,
      slug,
      callerId: deps.callerId,
      ...(deps.platform && { platform: deps.platform }),
    };
    const preview = await unregisterNest({ ...request, dryRun: true });
    if (preview.refusal && !options.dryRun) {
      fail(deps, preview.refusal);
      return;
    }
    if (preview.refusal) deps.print(warning(OWNER_ONLY_LINE));
    deps.print(`Taking the Nest ${slug} off your Home's list`);
    deps.print(field("Folder", pathStyle(resolve(homePath, preview.entry.path))));
    deps.print("Writes:");
    deps.print(`  ${pathStyle(".nido/home.json")} in the Home: takes ${slug} off the list`);
    deps.print(secondary("Keeps the folder, its `.nido/nest.json` and its `.nido`, as they are."));
    if (options.dryRun) {
      deps.print("");
      deps.print(secondary("Dry run: nothing was written."));
      return;
    }
    if (!deps.interactive) {
      fail(
        deps,
        `Unable to unregister \`${slug}\`: this needs your confirmation. Run \`nido nest unregister ${slug}\` in a terminal.`,
      );
      return;
    }
    const typed = await askTyped(deps, `Type the Nest's slug, ${slug}, to take it off the list`);
    if (typed === null || typed.trim() !== slug) {
      fail(deps, `Nothing was written: that isn't the Nest's slug, \`${slug}\`.`);
      return;
    }
    await unregisterNest(request);
    deps.print("");
    deps.print(success(`${slug} is off your Home's list. Its folder is as it was.`));
  } catch (error) {
    fail(deps, error instanceof Error ? error.message : String(error));
  }
}

/** The deps for a real run, from this process. */
export function processNestsDeps(): NestsCommandDeps {
  return {
    env: process.env,
    cwd: process.cwd(),
    callerId: process.getuid?.() ?? null,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    setExitCode: (code) => {
      process.exitCode = code;
    },
  };
}
