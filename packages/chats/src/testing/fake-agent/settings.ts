import { RequestError } from "@agentclientprotocol/sdk";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type * as v2 from "@agentclientprotocol/sdk/experimental/v2/unstable";

// A session's model, effort, fast switch and mode, as Claude Code's adapter offers them: in version
// 1 the mode both as old-style modes and as a config option, in version 2 only as a config option.
// Only a few of its choices.

const modes = [
  { id: "default", name: "Manual", description: "Always ask before making changes" },
  { id: "acceptEdits", name: "Accept edits", description: "Automatically accept all file edits" },
  { id: "plan", name: "Plan", description: "Create a plan before making changes" },
] as const;

const choices = {
  model: [
    { value: "default", name: "Default (recommended)" },
    { value: "haiku", name: "Haiku" },
  ],
  effort: [
    { value: "low", name: "Low" },
    { value: "medium", name: "Medium" },
  ],
  mode: modes.map(({ id, name, description }) => ({ value: id, name, description })),
} as const;

type SelectId = keyof typeof choices;

function isSelectId(id: string): id is SelectId {
  return Object.hasOwn(choices, id);
}

/** One session's settings. */
export class SessionSettings {
  readonly #values: Record<SelectId, string> = {
    model: "default",
    effort: "medium",
    mode: "default",
  };
  #fast = false;

  get mode(): string {
    return this.#values.mode;
  }

  modes(): acp.SessionModeState {
    return { currentModeId: this.#values.mode, availableModes: [...modes] };
  }

  configOptions(): acp.SessionConfigOption[] {
    return this.#options().map(({ configId, ...option }) => ({ id: configId, ...option }));
  }

  /** The same options in version 2, which names an option's ID `configId`. */
  configOptionsV2(): v2.SessionConfigOption[] {
    return this.#options();
  }

  #options() {
    const select = (configId: SelectId, name: string, category: string) => ({
      configId,
      name,
      category,
      type: "select" as const,
      currentValue: this.#values[configId],
      options: [...choices[configId]],
    });
    return [
      select("model", "Model", "model"),
      select("effort", "Effort", "thought_level"),
      { configId: "fast", name: "Fast mode", type: "boolean" as const, currentValue: this.#fast },
      select("mode", "Mode", "mode"),
    ];
  }

  /** Sets an option; fails for an unknown option or value. */
  set(id: string, value: string | boolean) {
    if (id === "fast" && typeof value === "boolean") {
      this.#fast = value;
      return;
    }
    if (
      isSelectId(id) &&
      typeof value === "string" &&
      choices[id].some((choice) => choice.value === value)
    ) {
      this.#values[id] = value;
      return;
    }
    throw RequestError.invalidParams({ configId: id, value }, "Unknown option or value");
  }
}
