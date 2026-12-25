import { basename, isAbsolute, resolve } from "node:path";
import * as prompt from "@clack/prompts";
import {
  buildApproval,
  createSetupBlueprint,
  executeSetupBlueprint,
  expandHome,
  getSetupBlueprintFileDiff,
  homeLocatorPath,
  isNidoHome,
  notAHomeMessage,
  readHomeLocator,
  saveHomeLocator,
  savedHomeMissingMessage,
  type HomeLocator,
  type SetupResolutionOption,
} from "@nido/core";
import { installDaemonForHome } from "@nido/daemon";
import {
  collectSetupDraft,
  createClackPromptPort,
  createNoTerminalPromptPort,
  SetupNeedsTerminalError,
  type SetupCommandDeps,
  type SetupOptions,
} from "../prompts/setup-prompts.js";
import { renderDiff, renderSetupReview } from "../ui/setup-review.js";
import {
  danger,
  dangerStrong,
  heading,
  path,
  secondary,
  successStrong,
  warningStrong,
} from "../ui/style.js";

/**
 * Reads the saved Home location. Null when setup must leave the locator alone: none is
 * configured, or it can't be read.
 */
async function readLocator(deps: SetupCommandDeps): Promise<HomeLocator | null> {
  if (!deps.homeLocatorPath) return null;
  try {
    return await readHomeLocator(deps.homeLocatorPath, deps.fs);
  } catch (error) {
    // readHomeLocator's errors already say which file and why, in plain words.
    const reason = error instanceof Error ? error.message : String(error);
    deps.print(warningStrong(`⚠️ ${reason} Setup won't change it.`));
    return null;
  }
}

async function saveLocator(deps: SetupCommandDeps, homePath: string): Promise<void> {
  if (!deps.homeLocatorPath) return;
  try {
    const { backupPath } = await saveHomeLocator(deps.homeLocatorPath, homePath, deps.fs);
    deps.print(`  ${secondary("Saved as your Nido Home.")}`);
    if (backupPath) {
      deps.print(`  ${secondary("Old Home location file kept as:")} ${path(basename(backupPath))}`);
    }
  } catch (error) {
    deps.print(
      warningStrong(
        `⚠️ Nido setup succeeded, but was unable to save the Home location: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ),
    );
  }
}

async function enableDaemon(deps: SetupCommandDeps, homePath: string): Promise<void> {
  if (!deps.installDaemon) return;
  try {
    await deps.installDaemon(homePath);
    deps.print(`  ${secondary("Background monitor:")} installed`);
  } catch (error) {
    deps.print(
      warningStrong(
        `\u26A0\uFE0F Nido setup succeeded, but was unable to install the background monitor: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ),
    );
  }
}

/** The absolute folder a typed Home path means, or null when it's empty. */
function resolveHomeAnswer(answer: string): string | null {
  const expanded = expandHome(answer.trim());
  if (!expanded) return null;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(process.cwd(), expanded);
}

const NEW_HOME_NEEDS_TERMINAL =
  'Creating a new Home can\'t be done without a terminal yet: run `nido setup` in a terminal and choose "Create a new Home".';
/** The missing-Home warning without a terminal: what an agent can do, and what needs the user. */
const savedHomeMissingWithoutTerminal = (homePath: string) =>
  `${savedHomeMissingMessage(homePath)} ${NEW_HOME_NEEDS_TERMINAL}`;
const SETUP_NEEDS_TERMINAL =
  "Setup asks questions, which need a terminal. Run `nido setup` in a terminal.";

/** Asks for the folder the Home moved to until it is a Nido Home. Null when canceled. */
async function askForMovedHome(deps: SetupCommandDeps): Promise<string | null> {
  while (true) {
    const answer = await deps.prompts.text("Where is your Nido Home now?", "");
    if (answer === null) return null;
    const homePath = resolveHomeAnswer(answer);
    if (!homePath) continue;
    if (await isNidoHome(homePath, deps.fs)) return homePath;
    deps.print(danger(`  ${notAHomeMessage(homePath)}`));
  }
}

/** Saves the found Home where setup writes a new Home's path: the locator and the daemon. */
async function useFoundHome(deps: SetupCommandDeps, homePath: string): Promise<SetupOutcome> {
  await saveLocator(deps, homePath);
  await enableDaemon(deps, homePath);
  deps.print(`\n${successStrong(`✨ Nido now uses your Home at ${path(homePath)}.`)}`);
  return "done";
}

/** Why the flags can't be used together, or null when they can. */
function setupOptionsProblem(options: SetupOptions): string | null {
  if (options.home !== undefined && options.newHome) {
    return "Choose one: `--home <path>` or `--new-home --yes`.";
  }
  if (options.newHome && !options.yes) {
    return "`nido setup --new-home` creates a new, empty Home and stops using the saved one. Add `--yes` to confirm.";
  }
  if (options.yes && !options.newHome) return "`--yes` only goes with `--new-home`.";
  return null;
}

/**
 * How setup ended: `done` when it finished, `stopped` when the user chose to stop, and `failed`
 * when it couldn't continue. Only `failed` exits with failure.
 */
export type SetupOutcome = "done" | "stopped" | "failed";

/**
 * The saved Home can't be found. Asks whether it moved or a new Home is wanted, and never
 * recreates an empty Home at the old path without asking. Returns "new" to continue with the
 * new-Home flow, or the outcome when setup ends here.
 */
async function handleMissingSavedHome(
  deps: SetupCommandDeps,
  savedPath: string,
): Promise<"new" | SetupOutcome> {
  const { home, newHome } = deps.options ?? {};
  if (home === undefined && !deps.interactive) {
    // An agent asks the user, then reruns setup with `--home`; a new Home needs the user's terminal,
    // so plain setup and `--new-home --yes` stop here, before the new-Home flow's first question.
    deps.print(warningStrong(`⚠️ ${savedHomeMissingWithoutTerminal(savedPath)}`));
    return "failed";
  }
  deps.print(warningStrong(`⚠️ ${savedHomeMissingMessage(savedPath)}`));
  if (home !== undefined) {
    const homePath = resolveHomeAnswer(home);
    if (homePath && (await isNidoHome(homePath, deps.fs))) return useFoundHome(deps, homePath);
    deps.print(danger(notAHomeMessage(homePath ?? home)));
    return "failed";
  }
  // `--yes` already confirmed it (`setupOptionsProblem` checks).
  if (newHome) return "new";
  const choice = await deps.prompts.select<"find" | "new">("What would you like to do?", [
    { value: "find", label: "Find my Home (it moved)" },
    { value: "new", label: "Create a new Home" },
  ]);
  if (choice === null) return "stopped";
  if (choice === "new") {
    const confirmed = await deps.prompts.confirm(
      `Create a new, empty Nido Home? Nido will stop using the Home saved at ${savedPath}.`,
      false,
    );
    return confirmed ? "new" : "stopped";
  }
  const homePath = await askForMovedHome(deps);
  if (homePath === null) return "stopped";
  return useFoundHome(deps, homePath);
}

export async function runSetupCommand(deps: SetupCommandDeps): Promise<SetupOutcome> {
  try {
    return await runSetup(deps);
  } catch (error) {
    // Without a terminal, a question setup reaches stops it with failure, never a silent success.
    if (!(error instanceof SetupNeedsTerminalError)) throw error;
    deps.print(danger(SETUP_NEEDS_TERMINAL));
    return "failed";
  }
}

async function runSetup(deps: SetupCommandDeps): Promise<SetupOutcome> {
  const options = deps.options ?? {};
  const optionsProblem = setupOptionsProblem(options);
  if (optionsProblem) {
    deps.print(danger(optionsProblem));
    return "failed";
  }
  const missingHomeOption = options.home !== undefined || options.newHome === true;
  // One Home per user: once setup has saved a Home, rerunning setup works in that Home.
  const locator = await readLocator(deps);
  // An older Nido's locator that names a Home counts as saved; setup rewrites it at the end.
  let savedHomePath =
    locator?.status === "older" && locator.homePath && (await isNidoHome(locator.homePath, deps.fs))
      ? locator.homePath
      : undefined;
  const savedHomeExists = locator?.status === "ok" && (await isNidoHome(locator.homePath, deps.fs));
  if (missingHomeOption && !(locator?.status === "ok" && !savedHomeExists)) {
    deps.print(
      danger("`--home` and `--new-home` are only for when your saved Home can't be found."),
    );
    return "failed";
  }
  if (locator?.status === "ok") {
    if (savedHomeExists) {
      savedHomePath = locator.homePath;
    } else {
      const outcome = await handleMissingSavedHome(deps, locator.homePath);
      if (outcome !== "new") {
        if (outcome === "stopped") deps.print(`\n${secondary("Setup canceled.")}`);
        return outcome;
      }
    }
  }
  const draft = await collectSetupDraft(deps, savedHomePath);
  if (draft === null) {
    deps.print(`\n${secondary("Setup canceled.")}`);
    return "stopped";
  }

  const blueprintResult = await createSetupBlueprint(draft, deps.fs ? { fs: deps.fs } : undefined);
  if (blueprintResult.status === "invalid") {
    deps.print(`\n${dangerStrong("❌ Unable to continue setup because of validation issues:")}`);
    for (const issue of blueprintResult.issues) {
      deps.print(danger(`  • ${issue.message}`));
    }
    return "failed";
  }

  const blueprint = blueprintResult.blueprint;
  if (savedHomePath && resolve(blueprint.home.path) !== resolve(savedHomePath)) {
    deps.print(
      `\n${dangerStrong(`❌ Setup only works in your saved Nido Home: ${savedHomePath}`)}`,
    );
    return "failed";
  }
  renderSetupReview(blueprint, deps.print);

  const unresolvableConflicts = blueprint.findings.filter(
    (f) => f.severity === "conflict" && (!f.resolutions || f.resolutions.length === 0),
  );

  if (unresolvableConflicts.length > 0) {
    deps.print(`\n${dangerStrong("❌ Unable to continue setup because of unresolved conflicts:")}`);
    for (const conflict of unresolvableConflicts) {
      deps.print(danger(`  • ${conflict.message}`));
    }
    return "failed";
  }

  const acknowledgedFindings: string[] = [];
  const resolutions: Record<string, SetupResolutionOption> = {};

  for (const finding of blueprint.findings) {
    if (finding.resolutions && finding.resolutions.length > 0) {
      if (finding.code === "file-content-mismatch") {
        deps.print(`\n${warningStrong(`⚠️ File content mismatch: ${finding.message}`)}`);
        const viewDiff = await deps.prompts.confirm(
          `View diff for ${finding.path ?? finding.id}?`,
          true,
        );
        if (viewDiff === null) return "stopped";

        if (viewDiff) {
          const diffChunks = await getSetupBlueprintFileDiff(blueprint, finding.id, deps.fs);
          if (diffChunks) {
            deps.print(`\n${heading(`Diff for ${finding.path ?? finding.id}:`)}`);
            renderDiff(diffChunks, deps.print);
          }
        }
      }

      const filename = finding.path ? basename(finding.path) : "file";
      const options = finding.resolutions.map((r) => {
        let label: string = r;
        if (r === "keep-existing") {
          label = "Keep existing file";
        } else if (r === "replace-with-nido") {
          label = "Replace with Nido version (Recommended)";
        } else if (r === "rename-existing") {
          label = `Rename existing to ${filename}.bak`;
        }
        return { value: r, label };
      });

      const choice = await deps.prompts.select<SetupResolutionOption>(
        `How would you like to resolve "${finding.path ?? finding.id}"?`,
        options,
      );
      if (choice === null) return "stopped";

      resolutions[finding.id] = choice;
      acknowledgedFindings.push(finding.id);
    } else if (finding.severity === "warning") {
      deps.print(`\n${warningStrong(`⚠️ Warning: ${finding.message}`)}`);
      const ack = await deps.prompts.confirm("Acknowledge this warning to proceed?", true);
      if (!ack) {
        deps.print(`\n${secondary("Setup aborted by user.")}`);
        return "stopped";
      }
      acknowledgedFindings.push(finding.id);
    }
  }

  const proceed = await deps.prompts.confirm("Proceed with setup?", true);
  if (!proceed) {
    deps.print(`\n${secondary("Setup aborted by user.")}`);
    return "stopped";
  }

  const approval = buildApproval(acknowledgedFindings, resolutions);
  const execResult = await executeSetupBlueprint(
    blueprint,
    approval,
    deps.fs ? { fs: deps.fs } : undefined,
  );

  if (execResult.status === "complete") {
    deps.print(`\n${successStrong("✨ Nido Nest created successfully!")}`);
    deps.print(`  ${secondary("Home:")} ${path(execResult.result.homePath)}`);
    deps.print(`  ${secondary("Nest:")} ${path(execResult.result.nest.path)}`);
    if (locator && (locator.status === "older" || execResult.result.homePath !== savedHomePath)) {
      await saveLocator(deps, execResult.result.homePath);
    }

    if (execResult.result.backups && execResult.result.backups.length > 0) {
      deps.print(`\n${heading("📦 Backed up existing files:")}`);
      for (const b of execResult.result.backups) {
        deps.print(`  • ${basename(b.originalPath)} → ${basename(b.backupPath)}`);
      }
    }
    await enableDaemon(deps, execResult.result.homePath);
    return "done";
  } else if (execResult.status === "blocked") {
    deps.print(`\n${dangerStrong("❌ Setup execution was blocked:")}`);
    for (const f of execResult.findings) {
      deps.print(danger(`  • ${f.message}`));
    }
    return "failed";
  } else {
    deps.print(`\n${warningStrong("⚠️ Setup execution was interrupted:")}`);
    for (const f of execResult.findings) {
      deps.print(`  • ${f.message}`);
    }
    return "failed";
  }
}

export async function setup(options: SetupOptions = {}): Promise<SetupOutcome> {
  prompt.intro("🪺 Welcome to Nido — Human & AI Shared Workspace");
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const deps: SetupCommandDeps = {
    prompts: interactive ? createClackPromptPort() : createNoTerminalPromptPort(),
    print: (line) => console.log(line),
    installDaemon: async (homePath) => {
      await installDaemonForHome(homePath);
    },
    homeLocatorPath: homeLocatorPath(process.env) ?? undefined,
    interactive,
    options,
  };
  const outcome = await runSetupCommand(deps);
  if (outcome === "done") {
    prompt.outro("✨ Setup complete!");
  } else {
    prompt.cancel("Setup finished with no changes.");
  }
  return outcome;
}
