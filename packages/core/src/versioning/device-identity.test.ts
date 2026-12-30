import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  defaultDeviceName,
  deviceIdentityPath,
  ensureDeviceIdentity,
  type DeviceIdentityFileSystem,
} from "./device-identity.js";

const STATE = join("/", "state", "nido");
const PATH = deviceIdentityPath(STATE);
const ID = "0192f0c4-7b1e-7c3a-9d42-6f1e2a3b4c5d";
const OTHER_ID = "0192f0c4-7b1e-7c3a-9d42-6f1e2a3b4c5e";
const options = {
  hostname: () => "studio.local",
  idFactory: () => ID,
  now: () => new Date("2026-11-10T09:30:00.000Z"),
};

function fileError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function memoryFs(content?: string) {
  const files = new Map<string, string>(content === undefined ? [] : [[PATH, content]]);
  const folders: string[] = [];
  const modes: (number | undefined)[] = [];
  const fs: DeviceIdentityFileSystem = {
    stat: async (path) => (files.has(path) ? { kind: "file" } : null),
    readText: async (path) => files.get(path) ?? "",
    writeText: async (path, text) => void files.set(path, text),
    writeTextExclusive: async (path, text, mode) => {
      if (files.has(path)) throw fileError("EEXIST");
      files.set(path, text);
      modes.push(mode);
    },
    mkdir: async (path) => void folders.push(path),
  };
  return { fs, files, folders, modes };
}

const failure = (run: Promise<unknown>) =>
  run.then(
    () => null,
    (reason: unknown) => reason,
  );

describe("defaultDeviceName", () => {
  test("uses the host name up to its first dot, at most 64 characters", () => {
    expect(defaultDeviceName("studio.local")).toBe("studio");
    expect(defaultDeviceName("server")).toBe("server");
    expect(defaultDeviceName("x".repeat(80))).toBe("x".repeat(64));
  });

  test("is null when there's no host name", () => {
    expect(defaultDeviceName("")).toBeNull();
    expect(defaultDeviceName(".local")).toBeNull();
  });
});

describe("ensureDeviceIdentity", () => {
  test("creates the identity, and the state folder when it doesn't exist", async () => {
    const { fs, files, folders, modes } = memoryFs();
    const identity = await ensureDeviceIdentity(STATE, { fs, ...options });
    expect(identity).toEqual({
      version: 1,
      id: ID,
      name: "studio",
      createdAt: "2026-11-10T09:30:00.000Z",
    });
    expect(folders).toEqual([STATE]);
    expect(modes).toEqual([0o600]);
    expect(JSON.parse(files.get(PATH) ?? "")).toEqual(identity);
  });

  test("returns the existing identity and never rewrites it", async () => {
    const { fs, files } = memoryFs();
    const first = await ensureDeviceIdentity(STATE, { fs, ...options });
    const before = files.get(PATH);
    const again = { fs, ...options, idFactory: () => OTHER_ID };
    expect(await ensureDeviceIdentity(STATE, again)).toEqual(first);
    expect(files.get(PATH)).toBe(before);
  });

  test("uses the other process's identity when both create one at once", async () => {
    const { fs, files } = memoryFs();
    const winner = { version: 1, id: OTHER_ID, name: null, createdAt: "2026-11-10T09:29:59.000Z" };
    fs.writeTextExclusive = async (path) => {
      files.set(path, JSON.stringify(winner));
      throw fileError("EEXIST");
    };
    expect(await failure(ensureDeviceIdentity(STATE, { fs, ...options }))).toBeNull();
    expect(await ensureDeviceIdentity(STATE, { fs, ...options })).toMatchObject({ id: OTHER_ID });
  });

  test("writes the identity into an empty file that a crash left", async () => {
    const { fs, files } = memoryFs("");
    const identity = await ensureDeviceIdentity(STATE, { fs, ...options });
    expect(identity.id).toBe(ID);
    expect(JSON.parse(files.get(PATH) ?? "")).toEqual(identity);
  });

  test("stops on a broken file and leaves it alone", async () => {
    const wrongId = JSON.stringify({ version: 1, id: "x", name: "a", createdAt: "2026-11-10" });
    for (const content of ["{ not json", wrongId]) {
      const { fs, files } = memoryFs(content);
      const error = await failure(ensureDeviceIdentity(STATE, { fs, ...options }));
      expect(error).toMatchObject({ code: "device-invalid", path: PATH });
      expect(files.get(PATH)).toBe(content);
    }
  });

  test("says that the state folder can't be written", async () => {
    const { fs } = memoryFs();
    fs.writeTextExclusive = async () => {
      throw fileError("EACCES");
    };
    const error = await failure(ensureDeviceIdentity(STATE, { fs, ...options }));
    expect(error).toMatchObject({ code: "write-denied", path: STATE });
  });
});
