import type {
  AgentInstallEvent,
  AgentSummary,
  InstallEnd,
  InstallFailureReason,
  InstallStep,
} from "../contract";

// What an agent's install row shows: its status under the name, its button, and the lines below.
// The words are the install wording's, sections 3 to 5.

/** An install as one window knows it: from the Home's install events, or a refused request. */
export type InstallProgress =
  | { kind: "none" }
  | {
      kind: "running";
      step: InstallStep;
      /** When it started, by this window's clock: the event's time since start, taken from now. */
      startedAt: number;
    }
  | {
      kind: "ended";
      end: InstallEnd;
      /** The version it was installing, from its steps, or null when no step said. */
      version: string | null;
    }
  /** Refused before it started, with the server's own sentence. */
  | { kind: "refused"; message: string };

/** The progress an install event leaves after `previous`, read at `receivedAt`. */
export function progressFrom(
  event: AgentInstallEvent,
  receivedAt: number,
  previous: InstallProgress,
): InstallProgress {
  if (event.type === "install-ended") {
    const step = previous.kind === "running" ? previous.step : null;
    const version = step !== null && step.kind !== "finding-version" ? step.version : null;
    return { kind: "ended", end: event.end, version };
  }
  return { kind: "running", step: event.step, startedAt: receivedAt - event.elapsedMs };
}

/** One line under the row: done, in progress, or an error. */
export type InstallLine = { kind: "done" | "working" | "error" | "plain"; text: string };

export type InstallView = {
  /** Under the name, or null for none. */
  status: string | null;
  /** The button at the end of the row, or null while the agent is ready. */
  action: { kind: "install" | "cancel" | "retry"; label: string } | null;
  lines: InstallLine[];
};

/** The download's size as the wording writes it, such as `42 MB`. */
export function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
}

/**
 * Why an install failed, as its row says it. `version` is the one it was installing, when known.
 */
export function failureText(
  reason: InstallFailureReason,
  agentName: string,
  version: string | null,
): string {
  const unknown = "Unable to install: unknown error";
  switch (reason) {
    case "unreachable":
    case "timeout":
      return "Unable to install: the download server isn't responding";
    case "disk-full":
      return "Unable to install: not enough disk space";
    case "start-check":
    case "adapter-invalid":
      return `Unable to install: ${agentName} didn't start`;
    case "registry-refused":
    case "entry-refused":
      return "Unable to install: the agent list couldn't be read";
    case "not-listed":
      return `Unable to install: ${agentName} isn't listed right now`;
    case "version-missing":
      return version === null
        ? unknown
        : `Unable to install: version ${version} isn't available to download`;
    case "integrity":
      return "Unable to install: the download didn't match the expected file";
    case "failed":
      return unknown;
  }
}

/** The steps so far: each one done, the current one in progress. */
function stepLines(step: InstallStep, agentName: string): InstallLine[] {
  if (step.kind === "finding-version") {
    return [{ kind: "working", text: "Finding the latest version…" }];
  }
  const version: InstallLine = { kind: "done", text: `Version ${step.version}` };
  if (step.kind === "downloading") {
    const text = step.bytes > 0 ? `Downloading ${megabytes(step.bytes)}…` : "Downloading…";
    return [version, { kind: "working", text }];
  }
  const downloaded = step.bytes > 0 ? `Downloaded ${megabytes(step.bytes)}` : "Download complete";
  return [
    version,
    { kind: "done", text: downloaded },
    { kind: "working", text: `${agentName} is starting…` },
  ];
}

/** What `agent`'s install row shows, at `now`. */
export function installView(
  agent: Pick<AgentSummary, "name" | "programName" | "status" | "adapter">,
  progress: InstallProgress,
  now: number,
): InstallView {
  const install = { kind: "install", label: "Install" } as const;
  const retry = { kind: "retry", label: "Try again" } as const;
  if (progress.kind === "running") {
    const seconds = Math.max(0, Math.floor((now - progress.startedAt) / 1000));
    return {
      status: `Installing · ${seconds}s`,
      action: { kind: "cancel", label: "Cancel" },
      lines: stepLines(progress.step, agent.name),
    };
  }
  if (progress.kind === "ended" && progress.end.kind === "installed") {
    return {
      status: null,
      action: null,
      lines: [{ kind: "done", text: `${agent.name} is ready.` }],
    };
  }
  if (agent.adapter?.state === "installed") {
    return { status: null, action: null, lines: [] };
  }
  const notInstalled = "Not installed";
  if (progress.kind === "refused") {
    return {
      status: notInstalled,
      action: retry,
      lines: [{ kind: "error", text: progress.message }],
    };
  }
  if (progress.kind === "ended" && progress.end.kind === "failed") {
    const version = progress.version ?? agent.adapter?.listedVersion ?? null;
    const text = failureText(progress.end.reason, agent.name, version);
    return { status: notInstalled, action: retry, lines: [{ kind: "error", text }] };
  }
  if (progress.kind === "ended") {
    return {
      status: notInstalled,
      action: install,
      lines: [{ kind: "plain", text: "Installation canceled." }],
    };
  }
  // Before an install: whether the agent's own program is already on this computer. These two
  // lines name the program, not the agent.
  if (agent.status === "not-installed") {
    const text = `Install ${agent.programName} on this computer to use in Chats.`;
    return { status: notInstalled, action: install, lines: [{ kind: "plain", text }] };
  }
  const text = `Use your existing ${agent.programName} installation.`;
  return { status: null, action: install, lines: [{ kind: "plain", text }] };
}

/** Whether `agent` can take a message: Chats runs it as it is, or its adapter is installed. */
export function agentInstalled(agent: Pick<AgentSummary, "adapter">): boolean {
  return agent.adapter === null || agent.adapter.state === "installed";
}
