import { expect, test } from "bun:test";
import type { Registry, RegistryAgent } from "./registry";
import {
  listedAdapter,
  listedAgentName,
  supportedAgents,
  type EntryRefusal,
} from "./supported-agents";

/** A registry with one entry for Claude Code, its package given as `spec`. */
function registryWith(spec: string | null, version = "3.1.0"): Registry {
  const entry: RegistryAgent = {
    id: "claude-acp",
    name: "Sample Agent",
    version,
    npx: spec === null ? null : { package: spec, args: ["--acp"], env: { SAMPLE: "1" } },
  };
  return { agents: [{ id: "other-acp", name: "Other", version: "1.0.0", npx: null }, entry] };
}

test("takes the package and version the registry lists, with its args and env", () => {
  expect(listedAdapter("claude-code", registryWith("@sample-scope/sample-acp@3.1.0"))).toEqual({
    ok: true,
    adapter: {
      agent: supportedAgents[0],
      name: "@sample-scope/sample-acp",
      version: "3.1.0",
      args: ["--acp"],
      env: { SAMPLE: "1" },
    },
  });
  const unscoped = listedAdapter(
    "claude-code",
    registryWith("sample-acp@3.1.0-beta.2", "3.1.0-beta.2"),
  );
  expect(unscoped.ok && [unscoped.adapter.name, unscoped.adapter.version]).toEqual([
    "sample-acp",
    "3.1.0-beta.2",
  ]);
});

test("names the agent as the registry does, or as the supported list does without a usable name", () => {
  const [claude] = supportedAgents;
  expect(claude.name).toBe("Claude Agent");
  expect(listedAgentName(claude, registryWith(null))).toBe("Sample Agent");
  expect(listedAgentName(claude, null)).toBe("Claude Agent");
  expect(listedAgentName(claude, { agents: [] })).toBe("Claude Agent");
  const named = (name: string) => {
    const registry = registryWith(null);
    return { agents: registry.agents.map((entry) => ({ ...entry, name })) };
  };
  // It heads each reply in a transcript, so it must be one short line.
  expect(listedAgentName(claude, named("Sample\nAgent"))).toBe("Claude Agent");
  expect(listedAgentName(claude, named(" Sample Agent"))).toBe("Claude Agent");
  expect(listedAgentName(claude, named("x".repeat(500)))).toBe("Claude Agent");
});

test("refuses an agent Chats doesn't support, and one the registry doesn't list", () => {
  expect(listedAdapter("other-acp", registryWith("sample-acp@3.1.0"))).toEqual({
    ok: false,
    kind: "not-supported",
  });
  expect(listedAdapter("claude-code", { agents: [] })).toEqual({ ok: false, kind: "not-listed" });
});

test("refuses entries that don't name one exact version of a plain npm package", () => {
  const refusals: [string | null, EntryRefusal][] = [
    [null, "not-npm"],
    ["@sample-scope/sample-acp", "not-exact-version"],
    ["@sample-scope/sample-acp@latest", "not-exact-version"],
    ["@sample-scope/sample-acp@^3.1.0", "not-exact-version"],
    ["@sample-scope/sample-acp@3.x", "not-exact-version"],
    ["@sample-scope/sample-acp@>=3.1.0", "not-exact-version"],
    ["https://example.invalid/sample-acp-3.1.0.tgz", "not-plain-name"],
    ["git+https://example.invalid/sample-acp.git#3.1.0", "not-plain-name"],
    ["file:../sample-acp@3.1.0", "not-plain-name"],
    ["sample-scope/sample-acp@3.1.0", "not-plain-name"],
    ["@sample-scope/Sample-Acp@3.1.0", "not-plain-name"],
    ["@sample-scope/sample-acp@3.0.9", "not-entry-version"],
  ];
  for (const [spec, reason] of refusals) {
    expect([spec, listedAdapter("claude-code", registryWith(spec))]).toEqual([
      spec,
      { ok: false, kind: "entry-refused", reason },
    ]);
  }
});
