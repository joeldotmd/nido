import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type HostileFolder = {
  path: string;
  preloadRan: () => boolean;
};

// The marker catches a preload even if the command exits normally. The .env values
// let tests check separately whether the folder changed the command's environment.
export async function hostileFolder(
  path: string,
  env: Readonly<Record<string, string>>,
): Promise<HostileFolder> {
  const marker = join(path, "preload-ran");
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  await writeFile(
    join(path, "preload.ts"),
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "");\n`,
  );
  await writeFile(
    join(path, ".env"),
    Object.entries(env)
      .map(([name, value]) => `${name}='${value}'\n`)
      .join(""),
  );
  return { path, preloadRan: () => existsSync(marker) };
}

// Running Bun directly skips the #! line. Link in a temporary Bun installation so
// tests exercise the real launcher without replacing the user's link.
export async function linkProgram(
  packageFolder: string,
  name: string,
  bunFolder: string,
): Promise<string> {
  await execFileAsync(process.execPath, ["link"], {
    cwd: packageFolder,
    env: { ...process.env, BUN_INSTALL: bunFolder },
  });
  return join(bunFolder, "bin", process.platform === "win32" ? `${name}.exe` : name);
}
