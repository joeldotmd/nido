/** Why a request about chats can't be done, as its route answers. */
export type ChatsRequestErrorCode =
  | "nest-not-found"
  | "thread-not-found"
  | "request-not-found"
  | "step-not-found"
  | "answer-not-offered"
  | "retry-not-offered"
  | "message-not-waiting"
  | "agent-not-found"
  | "favorites-full"
  | "model-not-offered"
  | "mode-not-offered"
  | "mode-not-allowed"
  | "program-not-installed"
  | "folder-not-found"
  | "attachment-not-found"
  | "too-large"
  | "uploads-full"
  | "disk-full"
  | "speech-model-not-found"
  | "speech-not-supported"
  | "speech-model-not-installed"
  | "not-enough-memory"
  | "dictation-stopped"
  | "transcription-failed"
  | "too-many-dictations"
  | "invalid-request";

/** A request about chats that can't be done. The message is the one the route answers with. */
export class ChatsRequestError extends Error {
  constructor(
    readonly code: ChatsRequestErrorCode,
    message: string,
    /** IDs of unavailable uploads for `attachment-not-found`. */
    readonly attachments?: readonly string[],
  ) {
    super(message);
    this.name = "ChatsRequestError";
  }
}
