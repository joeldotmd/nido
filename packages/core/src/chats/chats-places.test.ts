import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { daemonStateKey } from "../daemon/daemon-places.js";
import { chatsStateFolder, chatsStatePlaces } from "./chats-places.js";

describe("chatsStateFolder", () => {
  // A Home that doesn't exist keys on its path as given, so these never touch real files.
  const home = "/no-such-home/nido";
  const key = (platform: NodeJS.Platform) => daemonStateKey(home, platform);
  const systemHome = () => "/system";
  const place = (env: Record<string, string>, platform: NodeJS.Platform, homePath = home) =>
    chatsStateFolder(homePath, { env, platform, homedir: systemHome });

  test("uses XDG_STATE_HOME on Linux, and ~/.local/state when it's unset", () => {
    expect(place({ XDG_STATE_HOME: "/x", HOME: "/u" }, "linux")).toBe(
      join("/x", "nido", "chats", key("linux")),
    );
    expect(place({ HOME: "/u" }, "linux")).toBe(
      join("/u", ".local", "state", "nido", "chats", key("linux")),
    );
  });

  test("uses Application Support on macOS", () => {
    expect(place({ HOME: "/u", XDG_STATE_HOME: "/x" }, "darwin")).toBe(
      join("/u", "Library", "Application Support", "nido", "chats", key("darwin")),
    );
  });

  test("uses LOCALAPPDATA on Windows, and the profile's AppData\\Local when it's unset", () => {
    expect(place({ LOCALAPPDATA: "/l", USERPROFILE: "/p" }, "win32")).toBe(
      join("/l", "nido", "chats", key("win32")),
    );
    expect(place({ USERPROFILE: "/p" }, "win32")).toBe(
      join("/p", "AppData", "Local", "nido", "chats", key("win32")),
    );
  });

  test("has no folder when nothing gives an absolute path", () => {
    const noHome = () => "";
    for (const platform of ["linux", "darwin", "win32"] as const) {
      expect(chatsStateFolder(home, { env: {}, platform, homedir: noHome })).toBeNull();
    }
  });

  test("gives the same Home the same folder, and two Homes different ones", () => {
    const env = { XDG_STATE_HOME: "/x" };
    expect(place(env, "linux")).toBe(place(env, "linux"));
    expect(place(env, "linux", "/no-such-home/other")).not.toBe(place(env, "linux"));
  });

  test("never puts the folder inside the Home", () => {
    const folder = place({ XDG_STATE_HOME: "/x" }, "linux");
    expect(folder?.startsWith(home)).toBe(false);
    expect(folder).not.toContain(".nido");
  });
});

describe("chatsStatePlaces", () => {
  const folder = join("/x", "nido", "chats", "0123456789abcdef");
  const places = chatsStatePlaces(folder);

  test("lays out the service, agents, checkpoints, folders and import", () => {
    expect(places.service).toBe(join(folder, "service"));
    expect(places.agents).toBe(join(folder, "agents", "agents.json"));
    expect(places.registry).toBe(join(folder, "agents", "registry.json"));
    expect(places.agentVersion("claude-code", "0.1.0")).toBe(
      join(folder, "agents", "claude-code", "0.1.0"),
    );
    expect(places.agentOptions("claude-code")).toBe(
      join(folder, "agents", "claude-code", "options.json"),
    );
    expect(places.recent).toBe(join(folder, "recent.json"));
    expect(places.favorites).toBe(join(folder, "favorites.json"));
    expect(places.agentStart).toBe(join(folder, "agent-start"));
    expect(places.uploads).toBe(join(folder, "uploads"));
    expect(places.speech.state).toBe(join(folder, "speech", "state.json"));
    expect(places.speech.model("sample")).toBe(join(folder, "speech", "models", "sample"));
    expect(places.speech.runtime("1.0.0")).toBe(join(folder, "speech", "runtime", "1.0.0"));
    expect(places.checkpoints("ab12")).toBe(join(folder, "checkpoints", "ab12"));
    expect(places.folderRules("ab12")).toBe(join(folder, "folders", "ab12.json"));
    expect(places.import).toBe(join(folder, "import"));
  });

  test("keeps each Nest's index and chats under its Nest ID", () => {
    expect(places.nestIndex("nest-1")).toBe(join(folder, "nests", "nest-1", "index.sqlite"));
    const thread = join(folder, "nests", "nest-1", "threads", "CONV-1");
    expect(places.thread("nest-1", "CONV-1")).toEqual({
      folder: thread,
      state: join(thread, "state.json"),
      steps: join(thread, "steps.jsonl"),
      events: join(thread, "events.jsonl"),
      heights: join(thread, "heights.json"),
    });
  });

  test("refuses an ID that would reach outside its place", () => {
    for (const id of ["", ".", "..", "a/b", "a\\b", "a\0b"]) {
      expect(() => places.nestIndex(id)).toThrow("Unable to use");
      expect(() => places.thread("nest-1", id)).toThrow("Unable to use");
      expect(() => places.checkpoints(id)).toThrow("Unable to use");
      expect(() => places.folderRules(id)).toThrow("Unable to use");
      expect(() => places.agentVersion("claude-code", id)).toThrow("Unable to use");
      expect(() => places.speech.model(id)).toThrow("Unable to use");
      expect(() => places.speech.runtime(id)).toThrow("Unable to use");
    }
  });
});
