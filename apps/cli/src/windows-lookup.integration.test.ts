import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { linkProgram, temporaryLocatorEnv } from "@nido/core/testing";

for (const bunBeside of [true, false]) {
  test.skipIf(process.platform !== "win32")(
    `checks whether linked nido.exe runs bun.exe from the current folder ${bunBeside ? "with" : "without"} the real bun.exe beside nido.exe`,
    async () => {
      const base = await mkdtemp(join(tmpdir(), "nido-lookup-"));
      try {
        const nido = await linkProgram(resolve(import.meta.dir, ".."), "nido", join(base, "bun"));
        if (bunBeside) await copyFile(process.execPath, join(dirname(nido), "bun.exe"));
        const folder = join(base, "folder");
        await mkdir(folder);
        const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
        await copyFile(join(system, "whoami.exe"), join(folder, "bun.exe"));
        const env = { ...process.env, ...temporaryLocatorEnv(join(base, "user")) };
        const result = spawnSync(nido, ["--version"], { cwd: folder, env, encoding: "utf8" });
        console.log("Windows bun.exe lookup for linked nido.exe", { bunBeside, ...result });
        expect(result.stdout).toStartWith("nido/");
      } finally {
        await rm(base, { recursive: true, force: true });
      }
    },
    30_000,
  );
}
