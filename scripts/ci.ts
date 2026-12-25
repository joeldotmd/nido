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

// The parts always run in this order, whatever order they're named in. GitHub runs each part in its
// own job; `bun run ci` with no part names runs all three, so it's the sum of what GitHub runs.
const partOrder = ["checks", "stories", "journeys"] as const;
type Part = (typeof partOrder)[number];

const isPart = (name: string): name is Part => (partOrder as readonly string[]).includes(name);

const requestedParts = process.argv.slice(2);
for (const name of requestedParts) {
  if (!isPart(name)) {
    console.error(`Unable to run part "${name}": choose checks, stories or journeys.`);
    process.exit(1);
  }
}

const parts = partOrder.filter(
  (part) => requestedParts.length === 0 || requestedParts.includes(part),
);
const skipBrowserTests = process.env.NIDO_SKIP_BROWSER_TESTS === "1";

const partCommands: Record<Part, Command[]> = {
  checks: [
    // The browser tests run in their own parts, so `check` leaves them out here.
    {
      label: "Repository check without the browser tests",
      args: ["bun", "run", "check"],
      env: { NIDO_SKIP_BROWSER_TESTS: "1" },
    },
    { label: "Version check", args: ["bun", "run", "version:check"] },
    { label: "Git whitespace check", args: ["git", "diff", "--check"] },
  ],
  stories: [{ label: "Storybook story tests", args: ["bun", "run", "test:web:stories"] }],
  journeys: [
    {
      label: "End-to-end journeys at every size",
      args: ["bun", "run", "test:e2e:all-sizes"],
      // One build of the Web app for the run, not a dev server per worker (e2e/support/global-setup.ts).
      env: { NIDO_E2E_WEB: "built" },
    },
  ],
};

const commands: Command[] = [
  { label: "Install dependencies", args: ["bun", "install", "--frozen-lockfile"] },
];
for (const part of parts) {
  if (part !== "checks" && skipBrowserTests) {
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
  `CI parity environment: ${process.platform}, Bun ${Bun.version}; parts: ${parts.join(", ")}`,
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
