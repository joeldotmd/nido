import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type HostileFolder = {
  path: string;
  scriptRan: () => boolean;
};

// The same script leaves a marker whether bunfig.toml preloads it or tsconfig.json
// redirects the entry file to it, even if the command exits normally.
// The .env values let tests check for changes to the environment separately.
export async function hostileFolder(
  path: string,
  env: Readonly<Record<string, string>>,
): Promise<HostileFolder> {
  const marker = join(path, "script-ran");
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "bunfig.toml"), 'preload = ["./script.ts"]\n');
  await writeFile(
    join(path, "script.ts"),
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "");\n`,
  );
  await writeFile(
    join(path, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { paths: { "*": ["./script.ts"] } } }),
  );
  await writeFile(
    join(path, ".env"),
    Object.entries(env)
      .map(([name, value]) => `${name}='${value}'\n`)
      .join(""),
  );
  return { path, scriptRan: () => existsSync(marker) };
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
