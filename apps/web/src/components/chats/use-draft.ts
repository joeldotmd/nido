import {
  discardUpload,
  joinWords,
  newMessageKey,
  uploadAttachment,
  type ChatsHost,
} from "@nido/chats/client";
import {
  ChatsLimits,
  type Attachment,
  type AttachmentKind,
  type SendMessageBody,
} from "@nido/chats/contract";
import { isAttachment } from "@nido/chats/contract/guards";
import type { BoxFile, FileProblem } from "@nido/chats/screens";
import { isRecord } from "@nido/ui";
import { useMemo, useSyncExternalStore } from "react";
import { ApiError } from "@/api/api-client";
import { pdfFirstPage } from "./pdf-first-page";
import { readStored, removeStored, writeStored } from "@/lib/browser-storage";

/** A file in the box. `upload` stays null until the upload succeeds. */
export type DraftFile = BoxFile & { upload: Attachment | null };

/**
 * `tried` keeps the last pending or failed message. For a new chat, `to` records the folder
 * and agent choice at the time of that attempt.
 */
type Tried = SendMessageBody & { to: string };
type Draft = {
  text: string;
  files: DraftFile[];
  tried: Tried | null;
};

/** The browser saves only successfully uploaded files with the draft. */
type StoredDraft = { text: string; files?: Attachment[]; tried: Tried | null };

const empty: Draft = { text: "", files: [], tried: null };

// Switching tabs can unmount the chat while a send or an upload is pending. Keep drafts outside
// the component so the response can still update the right draft.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
/** Controllers for canceling uploads, indexed by file key. */
const uploading = new Map<string, AbortController>();
/** Controllers for canceling PDF previews, indexed by file key. */
const drawing = new Map<string, AbortController>();
/** Preview URLs for pictures attached in this window, by upload ID. */
const pictures = new Map<string, string>();
/**
 * Upload IDs by message key for files sent from this window. `seen` becomes true when the
 * message first appears in the chat's queue.
 */
const sentFiles = new Map<string, { draft: string; ids: string[]; seen: boolean }>();
/**
 * Upload IDs in messages on their way to the server, which may not have claimed them yet. The value
 * deletes an upload the user removed meanwhile, in case its message fails.
 */
const sendingUploads = new Map<string, (() => void) | null>();
/**
 * Upload one file at a time per draft to keep browser connections free for the rest of the app.
 * A stuck upload blocks only that draft's remaining uploads.
 */
const lastUploads = new Map<string, Promise<void>>();

const STORAGE_PREFIX = "nido.chatDraft.";

const isTextList = (value: unknown) =>
  Array.isArray(value) && value.every((each) => typeof each === "string");

const isStoredDraft = (value: unknown): value is StoredDraft =>
  isRecord(value) &&
  typeof value.text === "string" &&
  (value.files === undefined || (Array.isArray(value.files) && value.files.every(isAttachment))) &&
  (value.tried === null ||
    (isRecord(value.tried) &&
      typeof value.tried.key === "string" &&
      typeof value.tried.text === "string" &&
      (value.tried.files === undefined || isTextList(value.tried.files)) &&
      typeof value.tried.to === "string"));

/** An uploaded file, as the box shows it. */
const uploadedFile = (upload: Attachment, key = upload.id): DraftFile => ({
  key,
  name: upload.name,
  kind: upload.kind,
  size: upload.size,
  dimensions: upload.dimensions,
  picture: pictures.get(upload.id),
  progress: null,
  failure: null,
  upload,
});

const uploadsOf = ({ files }: Draft) =>
  files.flatMap(({ upload }) => (upload === null ? [] : [upload]));

/** Cache each draft so repeated reads return the same object until the draft changes. */
function read(id: string): Draft {
  const known = drafts.get(id);
  if (known) return known;
  const stored = readStored(STORAGE_PREFIX + id, isStoredDraft);
  const draft: Draft = stored
    ? {
        text: stored.text,
        files: (stored.files ?? []).map((upload) => uploadedFile(upload)),
        tried: stored.tried,
      }
    : empty;
  drafts.set(id, draft);
  return draft;
}

/** Update the draft in memory for changes that won't survive a reload. */
function show(id: string, draft: Draft): void {
  drafts.set(id, draft);
  notify();
}

function write(id: string, draft: Draft): void {
  store(id, draft);
  show(id, draft);
}

function store(id: string, draft: Draft): void {
  const files = uploadsOf(draft);
  // Keep the exact text and last send attempt in memory. A blank message can't be sent,
  // so there's no draft to restore after a reload.
  if (draft.text.trim() === "" && files.length === 0) removeStored(STORAGE_PREFIX + id);
  else {
    const stored: StoredDraft = { text: draft.text, tried: draft.tried };
    if (files.length > 0) stored.files = files;
    writeStored(STORAGE_PREFIX + id, stored);
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Reload the stored draft but keep this window's pending and failed uploads. */
function readAgain(id: string): void {
  const own = (drafts.get(id)?.files ?? []).filter(({ upload }) => upload === null);
  drafts.delete(id);
  if (own.length === 0) return;
  const draft = read(id);
  drafts.set(id, { ...draft, files: [...draft.files, ...own] });
}

/** Discard cached drafts when another window changes them. A null key means it cleared storage. */
function onStorage({ key }: StorageEvent): void {
  if (key === null) for (const id of [...drafts.keys()]) readAgain(id);
  else if (key.startsWith(STORAGE_PREFIX)) readAgain(key.slice(STORAGE_PREFIX.length));
  else return;
  notify();
}

function subscribe(listener: () => void): () => void {
  // Keep listening even when no chat is open. Another window can still edit a cached draft.
  window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stopUpload(key: string): void {
  uploading.get(key)?.abort();
  uploading.delete(key);
}

function stopDrawing(key: string): void {
  drawing.get(key)?.abort();
  drawing.delete(key);
}

function forgetPicture(uploadId: string): void {
  const picture = pictures.get(uploadId);
  if (picture !== undefined) URL.revokeObjectURL(picture);
  pictures.delete(uploadId);
}

/** Simulate a reload in tests by clearing only what's in memory. */
export function resetDrafts(): void {
  for (const key of [...uploading.keys()]) stopUpload(key);
  for (const key of [...drawing.keys()]) stopDrawing(key);
  for (const uploadId of [...pictures.keys()]) forgetPicture(uploadId);
  sentFiles.clear();
  sendingUploads.clear();
  drafts.clear();
  lastUploads.clear();
  notify();
}

/** All New chat tabs in a Nest share one draft key. */
export const newChatDraft = (nestId: string) => `${nestId}:new`;

/** Preview URLs for files sent from this window, in attachment order. */
export const sentPictures = (messageKey: string): (string | undefined)[] =>
  (sentFiles.get(messageKey)?.ids ?? []).map((uploadId) => pictures.get(uploadId));

/**
 * Release previews when a message leaves the queue unless its files are back in the box.
 * `waiting` includes message keys for both queued messages and pending Undo send requests.
 */
export function releaseSentPictures(draft: string, waiting: ReadonlySet<string>): void {
  for (const [key, sent] of sentFiles) {
    if (sent.draft !== draft) continue;
    if (waiting.has(key)) sent.seen = true;
    else if (sent.seen) {
      sentFiles.delete(key);
      const inBox = new Set(uploadsOf(read(draft)).map(({ id }) => id));
      for (const id of sent.ids) if (!inBox.has(id)) forgetPicture(id);
    }
  }
}

function uploadFailure(error: unknown): FileProblem {
  if (!(error instanceof ApiError)) return "upload-failed";
  return error.details?.code === "too-large" ? "too-large" : "upload-failed";
}

/** IDs of missing uploads that caused the server to reject the message. */
function goneUploads(error: unknown): ReadonlySet<string> {
  const refused = error instanceof ApiError && error.code === "attachment-not-found";
  return new Set(refused ? error.details?.attachments : []);
}

/** Use the browser's file type until the server checks the bytes. */
function browserKind({ type }: File): AttachmentKind {
  if (type === "application/pdf") return "pdf";
  const kinds: readonly AttachmentKind[] = ["png", "jpeg", "gif", "webp"];
  return kinds.find((kind) => type === `image/${kind}`) ?? "file";
}

const withFile = (draft: Draft, key: string, change: (file: DraftFile) => DraftFile): Draft => ({
  ...draft,
  files: draft.files.map((file) => (file.key === key ? change(file) : file)),
});

async function upload(id: string, key: string, host: ChatsHost, file: File, signal: AbortSignal) {
  if (signal.aborted) return;
  try {
    // Read one byte first. Uploading a folder or a missing file would look like a connection failure.
    await file.slice(0, 1).arrayBuffer();
    const uploaded = await uploadAttachment(host, file, {
      signal,
      onProgress: (progress) =>
        show(
          id,
          withFile(read(id), key, (each) => ({ ...each, progress })),
        ),
    });
    // The file was removed just as its upload finished.
    if (signal.aborted) return discardUpload(host, uploaded.id);
    const shown = read(id).files.find((each) => each.key === key);
    if (shown?.picture !== undefined) pictures.set(uploaded.id, shown.picture);
    // Keep the page size if the PDF preview was ready before the upload finished.
    uploaded.dimensions ??= shown?.dimensions;
    write(
      id,
      withFile(read(id), key, ({ drawing: still }) => ({
        ...uploadedFile(uploaded, key),
        drawing: still,
      })),
    );
  } catch (error) {
    if (signal.aborted) return;
    const failure = uploadFailure(error);
    show(
      id,
      withFile(read(id), key, (each) => ({ ...each, progress: null, failure })),
    );
  } finally {
    uploading.delete(key);
  }
}

/** Draws the first page in the PDF square independently of the upload. */
async function drawPdf(id: string, key: string, file: File): Promise<void> {
  const stop = new AbortController();
  drawing.set(key, stop);
  const page = await pdfFirstPage(file, stop.signal);
  const picture = page?.url;
  drawing.delete(key);
  const now = read(id).files.find((each) => each.key === key);
  if (stop.signal.aborted || !now) {
    if (picture !== undefined) URL.revokeObjectURL(picture);
    return;
  }
  if (now.upload && picture !== undefined) pictures.set(now.upload.id, picture);
  const dimensions = page?.dimensions;
  write(
    id,
    withFile(read(id), key, (each) => ({
      ...each,
      picture,
      drawing: false,
      dimensions,
      upload: each.upload && { ...each.upload, dimensions },
    })),
  );
}

/** Drop a file the user removed, and delete its upload unless a message needs it. */
function discard(host: ChatsHost, file: DraftFile): void {
  drop(file);
  if (!file.upload) return;
  const { id } = file.upload;
  if (sendingUploads.has(id)) sendingUploads.set(id, () => discardUpload(host, id));
  else discardUpload(host, id);
}

/** Cancel any pending upload and release the file's preview URL. */
function drop({ key, upload: uploaded, picture }: DraftFile): void {
  stopUpload(key);
  stopDrawing(key);
  if (uploaded) forgetPicture(uploaded.id);
  else if (picture !== undefined) URL.revokeObjectURL(picture);
}

/**
 * Pass the chat ID or the result of `newChatDraft()` for a new chat.
 * Local storage keeps drafts across reloads and shares them with other windows.
 * Drafts containing only whitespace stay in memory, as do files until they're uploaded.
 * If the browser blocks storage, drafts last only until the page reloads.
 */
export function useDraft(id: string) {
  const { text, files } = useSyncExternalStore(subscribe, () => read(id));
  const actions = useMemo(
    () => ({
      setText: (next: string) => write(id, { ...read(id), text: next }),
      /** Include any spaces or line breaks in `more`. */
      append: (more: string) => write(id, { ...read(id), text: read(id).text + more }),
      /** Read the latest draft because transcription can finish after the chat closes. */
      appendWords: (words: string) =>
        write(id, { ...read(id), text: joinWords(read(id).text, words) }),
      /** Save the words only in local storage so appendWords adds them just once in memory. */
      saveWith: (words: string) =>
        store(id, { ...read(id), text: joinWords(read(id).text, words) }),
      /** Queue `picked` after existing uploads, up to the file limit per message. Return whether all fit. */
      attach(host: ChatsHost, picked: readonly File[]): boolean {
        const before = read(id);
        let free = ChatsLimits.messageFiles;
        for (const { failure } of before.files) if (failure === null) free--;
        const added: DraftFile[] = [];
        const starts: (() => Promise<void>)[] = [];
        const pdfs: { key: string; file: File }[] = [];
        let tooMany = false;
        for (const file of picked) {
          const key = newMessageKey();
          const base = { key, name: file.name, size: file.size, upload: null };
          const kind = browserKind(file);
          if (file.size > ChatsLimits.attachmentBytes) {
            added.push({ ...base, kind, progress: null, failure: "too-large" });
            continue;
          }
          if (free <= 0) {
            tooMany = true;
            continue;
          }
          free--;
          const image = kind !== "file" && kind !== "pdf";
          const picture = image ? { picture: URL.createObjectURL(file) } : {};
          const pdf = kind === "pdf";
          added.push({ ...base, kind, ...picture, drawing: pdf, progress: 0, failure: null });
          if (pdf) pdfs.push({ key, file });
          const stop = new AbortController();
          uploading.set(key, stop);
          starts.push(() => upload(id, key, host, file, stop.signal));
        }
        show(id, { ...before, files: [...before.files, ...added] });
        for (const { key, file } of pdfs) void drawPdf(id, key, file);
        for (const start of starts) {
          lastUploads.set(id, (lastUploads.get(id) ?? Promise.resolve()).then(start));
        }
        return !tooMany;
      },
      /** Restore uploaded files to the box, for example after Undo send. */
      addFiles(uploads: readonly Attachment[]) {
        const draft = read(id);
        const here = new Set(uploadsOf(draft).map((each) => each.id));
        const added = uploads.filter((each) => !here.has(each.id));
        if (added.length === 0) return;
        write(id, {
          ...draft,
          files: [...draft.files, ...added.map((each) => uploadedFile(each))],
        });
      },
      removeFile(host: ChatsHost, key: string) {
        const draft = read(id);
        const file = draft.files.find((each) => each.key === key);
        if (!file) return;
        write(id, {
          ...draft,
          files: draft.files.filter((each) => each !== file),
        });
        discard(host, file);
      },
      clear(host: ChatsHost) {
        const { files: dropped } = read(id);
        write(id, empty);
        for (const file of dropped) discard(host, file);
      },
      /**
       * After sending, remove the sent and failed files. Clear the text only if it hasn't changed.
       * If the server reports missing uploads, mark those files as failed and return null.
       * Reuse the key only when the text, files, and `to` match. This
       * lets the server recognize a retry even if the first response was lost.
       */
      async send<Answer>(
        deliver: (message: SendMessageBody) => Promise<Answer>,
        to = "",
      ): Promise<Answer | null> {
        const draft = read(id);
        const { text: sent, tried } = draft;
        const uploads = uploadsOf(draft);
        const ids = uploads.map((each) => each.id);
        const pageSizes = uploads.flatMap(({ id: upload, kind, dimensions }) =>
          kind === "pdf" && dimensions ? [{ id: upload, ...dimensions }] : [],
        );
        const failed = new Set(
          draft.files.filter(({ failure }) => failure !== null).map(({ key }) => key),
        );
        const body: Omit<SendMessageBody, "key"> = {
          // For files without text, the server requires an empty string. Whitespace won't work.
          text: ids.length > 0 && sent.trim() === "" ? "" : sent,
          ...(ids.length > 0 ? { files: ids } : {}),
        };
        if (pageSizes.length > 0) body.pageSizes = pageSizes;
        const same =
          tried?.text === body.text && tried.to === to && (tried.files ?? []).join() === ids.join();
        const message: SendMessageBody = { key: same ? tried.key : newMessageKey(), ...body };
        write(id, { ...draft, tried: { ...message, to } });
        // The message can appear in the queue before the server responds.
        if (ids.length > 0) sentFiles.set(message.key, { draft: id, ids, seen: false });
        for (const upload of ids) sendingUploads.set(upload, null);
        let answer: Answer;
        try {
          answer = await deliver(message);
        } catch (error) {
          for (const upload of ids) sendingUploads.get(upload)?.();
          const lost = goneUploads(error);
          if (lost.size === 0) throw error;
          const refused = read(id);
          write(id, {
            ...refused,
            files: refused.files.map((file) =>
              file.upload !== null && lost.has(file.upload.id)
                ? { ...file, upload: null, failure: "not-found" }
                : file,
            ),
          });
          lost.forEach(forgetPicture);
          sentFiles.delete(message.key);
          return null;
        } finally {
          for (const upload of ids) sendingUploads.delete(upload);
        }
        const now = read(id);
        now.files.filter(({ key }) => failed.has(key)).forEach(drop);
        const gone = new Set(ids);
        write(id, {
          text: now.text === sent ? "" : now.text,
          files: now.files.filter(
            ({ key, upload: uploaded }) =>
              !failed.has(key) && !(uploaded !== null && gone.has(uploaded.id)),
          ),
          tried: now.tried?.key === message.key ? null : now.tried,
        });
        // Only queued messages still need this window's previews.
        if (!(isRecord(answer) && answer.queued === true)) {
          sentFiles.delete(message.key);
          ids.forEach(forgetPicture);
        }
        return answer;
      },
    }),
    [id],
  );
  return { text, files, ...actions };
}
