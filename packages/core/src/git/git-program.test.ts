import { describe, expect, test } from "bun:test";
import {
  findGitProgram,
  isSuitableGitVersion,
  parseGitVersion,
  type GitProgramProbe,
} from "./git-program.js";
import { GitProgramError } from "./git-errors.js";

/** A system with the given programs: full path → what `--version` (or `xcode-select -p`) prints. */
function probe(
  platform: NodeJS.Platform,
  path: string,
  programs: Record<string, string | { exitCode: number; stdout: string }>,
  folders: string[] = [],
): GitProgramProbe & { started: string[] } {
  const started: string[] = [];
  return {
    platform,
    env: platform === "win32" ? { Path: path } : { PATH: path },
    started,
    isFile: async (file) => file in programs,
    isFolder: async (folder) => folders.includes(folder),
    run: async (file) => {
      started.push(file);
      const answer = programs[file];
      if (answer === undefined) return { exitCode: -1, stdout: "" };
      return typeof answer === "string" ? { exitCode: 0, stdout: answer } : answer;
    },
  };
}

async function failure(run: Promise<unknown>): Promise<GitProgramError> {
  const error = await run.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GitProgramError)) throw new Error("expected a GitProgramError");
  return error;
}

describe("parseGitVersion", () => {
  test("reads the version each system prints", () => {
    expect(parseGitVersion("git version 2.43.0\n")).toBe("2.43.0");
    expect(parseGitVersion("git version 2.39.5 (Apple Git-154)\n")).toBe("2.39.5");
    expect(parseGitVersion("git version 2.47.1.windows.1\n")).toBe("2.47.1");
    expect(parseGitVersion("git version 2.50\n")).toBe("2.50.0");
    expect(parseGitVersion("xcode-select: note: no developer tools were found")).toBeNull();
  });
});

describe("isSuitableGitVersion", () => {
  test("accepts 2.32.0 and newer", () => {
    expect(isSuitableGitVersion("2.32.0")).toBe(true);
    expect(isSuitableGitVersion("2.43.0")).toBe(true);
    expect(isSuitableGitVersion("3.0.0")).toBe(true);
    expect(isSuitableGitVersion("2.31.9")).toBe(false);
    expect(isSuitableGitVersion("2.30.2")).toBe(false);
    expect(isSuitableGitVersion("1.99.0")).toBe(false);
  });
});

describe("findGitProgram", () => {
  test("takes the first suitable Git on the PATH, with its full path", async () => {
    const system = probe("linux", "/opt/old/bin:/usr/bin", {
      "/opt/old/bin/git": "git version 2.25.1\n",
      "/usr/bin/git": "git version 2.43.0\n",
    });
    expect(await findGitProgram(system)).toEqual({
      path: "/usr/bin/git",
      version: "2.43.0",
    });
  });

  test("skips empty and relative PATH entries", async () => {
    const system = probe("linux", ":.:bin:/usr/bin", {
      git: "git version 2.43.0\n",
      "bin/git": "git version 2.43.0\n",
      "/usr/bin/git": "git version 2.43.0\n",
    });
    expect((await findGitProgram(system)).path).toBe("/usr/bin/git");
    expect(system.started).toEqual(["/usr/bin/git"]);
  });

  test("looks for git.exe on Windows, where the variable is named Path", async () => {
    const system = probe("win32", "C:\\Windows\\system32;C:\\Program Files\\Git\\cmd", {
      "C:\\Program Files\\Git\\cmd\\git.exe": "git version 2.47.1.windows.1\n",
    });
    expect(await findGitProgram(system)).toMatchObject({
      path: "C:\\Program Files\\Git\\cmd\\git.exe",
      version: "2.47.1",
    });
  });

  test("never starts /usr/bin/git on a Mac without the developer tools", async () => {
    const system = probe("darwin", "/usr/bin", {
      "/usr/bin/git": "git version 2.39.5 (Apple Git-154)\n",
      "/usr/bin/xcode-select": { exitCode: 2, stdout: "" },
    });
    const error = await failure(findGitProgram(system));
    expect(error.code).toBe("git-placeholder");
    expect(error.message).toBe(
      "Unable to use version history: Git isn't installed on this Mac. Install Apple's developer tools or Git 2.32 or newer, then try again.",
    );
    expect(system.started).toEqual(["/usr/bin/xcode-select"]);
  });

  test("uses /usr/bin/git on a Mac whose developer tools folder exists", async () => {
    const system = probe(
      "darwin",
      "/usr/bin",
      {
        "/usr/bin/git": "git version 2.39.5 (Apple Git-154)\n",
        "/usr/bin/xcode-select": "/Library/Developer/CommandLineTools\n",
      },
      ["/Library/Developer/CommandLineTools"],
    );
    expect((await findGitProgram(system)).version).toBe("2.39.5");
  });

  test("treats a developer tools folder that's gone as not installed", async () => {
    const system = probe("darwin", "/usr/bin", {
      "/usr/bin/git": "git version 2.39.5 (Apple Git-154)\n",
      "/usr/bin/xcode-select": "/Library/Developer/CommandLineTools\n",
    });
    expect((await failure(findGitProgram(system))).code).toBe("git-placeholder");
  });

  test("says which version was found when every Git is too old", async () => {
    const system = probe("linux", "/usr/bin", { "/usr/bin/git": "git version 2.30.2\n" });
    const error = await failure(findGitProgram(system));
    expect(error.code).toBe("git-too-old");
    expect(error.message).toBe(
      "Unable to use version history: the installed Git is version 2.30.2, and version 2.32 or newer is needed. Update Git, then try again.",
    );
  });

  test("says Git wasn't found when there is none", async () => {
    const error = await failure(findGitProgram(probe("linux", "/usr/bin", {})));
    expect(error.code).toBe("git-missing");
    expect(error.message).toBe(
      "Unable to use version history: Git wasn't found on this device. Install Git 2.32 or newer, then try again.",
    );
  });
});
