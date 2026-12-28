type Command = {
  label: string;
  args: string[];
  env?: Record<string, string>;
};

const packageJson = await Bun.file(new URL("../package.json", import.meta.url)).json();
const packageManager =
  typeof packageJson.packageManager === "string" ? packageJson.packageManager : "";
const match = /^bun@(\d+\.\d+\.\d+)$/.exec(packageManager);

if (!match) {
  console.error('package.json must pin Bun exactly via "packageManager": "bun@x.y.z".');
  process.exit(1);
}

const expectedBunVersion = match[1];
const supportedPlatforms = new Set<NodeJS.Platform>(["linux", "win32", "darwin"]);

if (!supportedPlatforms.has(process.platform)) {
  console.error(
    `Nido CI supports Linux, Windows, and macOS. Current platform: ${process.platform}.`,
  );
  process.exit(1);
}

if (Bun.version !== expectedBunVersion) {
  console.error(`GitHub CI requires Bun ${expectedBunVersion}; current Bun is ${Bun.version}.`);
  process.exit(1);
}

// With no names, run all parts in this order. Linux combines checks and web-unit.
// Windows runs them separately, as does macOS on ready pull requests.
// Only Linux runs stories and journeys.
const partOrder = ["checks", "web-unit", "stories", "journeys"] as const;
type Part = (typeof partOrder)[number];

const isPart = (name: string): name is Part => (partOrder as readonly string[]).includes(name);

// Only journeys accept Playwright's --shard=<current>/<total>.
const shardArgs = process.argv.slice(2).filter((arg) => arg.startsWith("--shard="));
const requestedParts = process.argv.slice(2).filter((arg) => !arg.startsWith("--shard="));
for (const name of requestedParts) {
  if (!isPart(name)) {
    console.error(`Unable to run part "${name}": choose checks, web-unit, stories, or journeys.`);
    process.exit(1);
  }
}
const shard = shardArgs.at(-1);
const shardMatch = shard === undefined ? null : /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
if (
  shard !== undefined &&
  (shardArgs.length > 1 ||
    !shardMatch ||
    Number(shardMatch[1]) > Number(shardMatch[2]) ||
    requestedParts.join(" ") !== "journeys")
) {
  console.error(
    `Unable to use ${shardArgs.join(" ")}: use bun run ci journeys --shard=<current>/<total> with 1 <= current <= total.`,
  );
  process.exit(1);
}

const parts = partOrder.filter(
  (part) => requestedParts.length === 0 || requestedParts.includes(part),
);
const skipBrowserTests = process.env.NIDO_SKIP_BROWSER_TESTS === "1";

const partCommands: Record<Part, Command[]> = {
  checks: [
    {
      label: "Repository check excluding browser and Web unit tests",
      args: ["bun", "run", "check"],
      env: { NIDO_SKIP_BROWSER_TESTS: "1", NIDO_SKIP_WEB_UNIT_TESTS: "1" },
    },
    { label: "Version check", args: ["bun", "run", "version:check"] },
    { label: "Git whitespace check", args: ["git", "diff", "--check"] },
  ],
  // Without the Storybook projects, test:web runs only the unit tests.
  "web-unit": [
    {
      label: "Web unit tests",
      args: ["bun", "run", "test:web"],
      env: { NIDO_SKIP_BROWSER_TESTS: "1" },
    },
  ],
  // A single browser page grew to 7.5 GB in a full run. Run the two parts in sequence
  // so the first part’s browsers exit before the second part starts with fresh ones.
  stories: [1, 2].map((index) => ({
    label: `Storybook story tests, part ${index} of 2`,
    args: ["bun", "run", "test:web:stories", `--shard=${index}/2`],
  })),
  journeys: [
    {
      label: "End-to-end journeys at every size",
      args: ["bun", "run", "test:e2e:all-sizes", ...shardArgs],
      // One build of the Web app for the run, not a dev server per worker (e2e/support/global-setup.ts).
      env: { NIDO_E2E_WEB: "built" },
    },
  ],
};

const commands: Command[] = [
  { label: "Install dependencies", args: ["bun", "install", "--frozen-lockfile"] },
];
for (const part of parts) {
  if ((part === "stories" || part === "journeys") && skipBrowserTests) {
    console.log(`Skipping the ${part} part (NIDO_SKIP_BROWSER_TESTS=1).`);
    continue;
  }
  commands.push(...partCommands[part]);
}

const environment = {
  ...process.env,
  CI: "true",
  GITHUB_ACTIONS: "true",
};

console.log(
  `CI parity environment: ${process.platform}, Bun ${Bun.version}; parts: ${parts.join(", ")}${shard ? ` (${shard})` : ""}`,
);

for (const command of commands) {
  console.log(`\n==> ${command.label}: ${command.args.join(" ")}`);
  const child = Bun.spawn(command.args, {
    cwd: process.cwd(),
    env: { ...environment, ...command.env },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) process.exit(exitCode);
}

console.log("\nCI parity check passed.");
