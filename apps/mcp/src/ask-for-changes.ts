import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type InputRequiredResult,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import type { Connection } from "@nido/core";
import type { ActionFacts } from "@nido/core/actions";
import { z } from "zod";
import type { AppAccess } from "./connected-app.js";
import type { ToolOperation } from "./tools/tool.js";

const QUESTION = "allow-changes";
const QUESTION_LIMIT_MS = 5 * 60_000;
/** Newer apps may never send an answer, so other calls don't wait for the full limit. */
const OTHER_CALL_LIMIT_MS = 60_000;

const ElicitationSchema = z.object({ form: z.unknown(), url: z.unknown() }).partial();
const CapabilitiesSchema = z.object({ elicitation: ElicitationSchema.optional() });
/** Newer MCP versions send the app's abilities with each call. */
const SentAppSchema = z.object({
  [CLIENT_CAPABILITIES_META_KEY]: CapabilitiesSchema,
});

function sentApp(server: McpServer, call: ServerContext) {
  const sent = SentAppSchema.safeParse(call.mcpReq.envelope);
  const capabilities = sent.success
    ? sent.data[CLIENT_CAPABILITIES_META_KEY]
    : CapabilitiesSchema.safeParse(server.server.getClientCapabilities()).data;
  const elicitation = capabilities?.elicitation;
  return {
    newer: sent.success,
    // An app that names no kind of question can show a form.
    canAsk: elicitation !== undefined && ("form" in elicitation || !("url" in elicitation)),
  };
}

type OpenQuestion = {
  closed: Promise<void>;
  close: () => void;
  /** A newer app answers in a new call, which may never come. */
  mayStayOpen: boolean;
};

/** Keep one pending question per app; later calls wait for its result. */
const openQuestions = new Map<string, OpenQuestion>();

function openQuestion(id: string, mayStayOpen: boolean): void {
  const { promise, resolve } = Promise.withResolvers<void>();
  openQuestions.set(id, { closed: promise, close: resolve, mayStayOpen });
}

function closeQuestion(id: string): void {
  openQuestions.get(id)?.close();
  openQuestions.delete(id);
}

async function waitForAnswer(
  question: OpenQuestion,
  id: string,
  signal: AbortSignal,
): Promise<void> {
  const ended = AbortSignal.any([signal, AbortSignal.timeout(OTHER_CALL_LIMIT_MS)]);
  const { promise, resolve } = Promise.withResolvers<void>();
  ended.addEventListener("abort", () => resolve(), { once: true });
  await Promise.race([question.closed, promise]);
  signal.throwIfAborted();
  const isStillOpen = ended.aborted && openQuestions.get(id) === question;
  // Closing a question that's still on screen would let a second one open.
  if (isStillOpen && question.mayStayOpen) closeQuestion(id);
}

/** Each phrase completes “Tell the user …” when the app can’t make the change. */
const BY_HAND: Record<ToolOperation, string> = {
  create: "what to create so they can do it themselves.",
  edit: "what to change so they can do it themselves.",
  move: "what to move and where so they can do it themselves.",
  "run move": "what to move and where so they can do it themselves.",
  "finish transfer": "which move or copy didn't finish so they can finish it themselves.",
  rename: "what to rename and what to call it so they can do it themselves.",
};

const questionFor = ({ name, word }: Connection) => ({
  message: `Allow ${name} to make changes? It will be able to create, edit, move, and rename files in your Nests and repositories. To turn this off later, run \`nido mcp set ${word} read\` in a terminal.`,
  // This confirmation has no form fields; the app can return Accept, Decline, or Cancel.
  requestedSchema: { type: "object" as const, properties: {} },
});

/**
 * Call this before each change. Returns null if the app may make it, or the question for the app
 * to show. Otherwise, it throws an error that says how to get the user's permission.
 */
export async function askForChanges(
  server: McpServer,
  call: ServerContext,
  {
    access,
    trustedHosts,
    action,
    operation,
    itemName,
  }: {
    access: AppAccess | null;
    trustedHosts: () => Promise<string[]>;
    action: ActionFacts;
    operation: ToolOperation;
    itemName: string;
  },
): Promise<InputRequiredResult | null> {
  const { signal } = call.mcpReq;
  const sent = sentApp(server, call);
  const refuse = (reason: string) => new Error(`Unable to ${operation} \`${itemName}\`: ${reason}`);
  const tellUser = `the user ${BY_HAND[operation]}`;
  const notChecked = () =>
    refuse(
      `this app's access couldn't be checked or saved. ${operation === "edit" ? "Nothing was changed. " : ""}Try again.\nIf it fails again, tell ${tellUser}`,
    );
  if (!access) throw notChecked();
  const { app, apps } = access;
  const { id, name, word } = app;

  const checked = <T>(answer: Promise<T>): Promise<T> =>
    answer.catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      throw notChecked();
    });
  let hosts: string[] | undefined;

  /** Returns null when the app may go on. */
  async function otherWay() {
    if (await apps.mayChange(id, action)) return null;
    hosts ??= await checked(trustedHosts());
    const asked = await checked(apps.askForChanges(id, hosts));
    if (asked.status === "declined")
      throw refuse(
        `the request to allow ${name} to make changes was declined. Tell ${tellUser} Don't ask again unless they bring it up.`,
      );
    const notYet = `the user hasn't allowed ${name} to make changes yet.`;
    return refuse(
      asked.status === "asked"
        ? `${notYet} Ask them to open \`${asked.link}\` and choose Allow. When they tell you to continue, try again.`
        : `${notYet} Ask them whether ${name} may create, edit, move, and rename files in their Nests and repositories. If they say yes, run \`nido mcp set ${word} write --yes\`, then try again.`,
    );
  }

  /** Recheck permission before saving an answer because it may change while the question is open. */
  async function finish(answer: "accept" | "decline" | "cancel"): Promise<null> {
    try {
      const before = await otherWay();
      if (before === null) return null;
      if (answer !== "cancel") await checked(apps.setChanges(id, answer === "accept", "app"));
      const after = await otherWay();
      if (after) throw after;
      return null;
    } finally {
      closeQuestion(id);
    }
  }

  const refusal = await otherWay().catch((error: unknown) => {
    closeQuestion(id);
    throw error;
  });
  if (refusal === null) {
    closeQuestion(id);
    return null;
  }
  // Only local apps can answer here; a remote app could submit approval using its own key.
  if (app.runsIn !== "local" || !sent.canAsk) throw refusal;

  const response = inputResponse(call.mcpReq.inputResponses, QUESTION);
  if (response.kind === "elicit") return finish(response.action);
  const other = openQuestions.get(id);
  if (other) {
    await waitForAnswer(other, id, signal);
    const after = await otherWay();
    if (after) throw after;
    return null;
  }
  openQuestion(id, sent.newer);
  const question = questionFor(app);
  if (sent.newer)
    return inputRequired({ inputRequests: { [QUESTION]: inputRequired.elicit(question) } });
  // Older clients use server-initiated elicitation; treat a failed prompt as Cancel.
  const answer = await call.mcpReq
    .elicitInput(question, { signal, timeout: QUESTION_LIMIT_MS })
    .then(
      ({ action: chosen }) => chosen,
      () => "cancel" as const,
    );
  return finish(answer);
}
