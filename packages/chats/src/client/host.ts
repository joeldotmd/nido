/** Abort with signal. Progress runs from 0 to 1 and can reach 1 before the server replies. */
export type ByteOptions = { signal?: AbortSignal; onProgress?: (sent: number) => void };

/** The parts of a click that decide whether a file opens in a new tab. */
export type OpenClick = { ctrlKey: boolean; metaKey: boolean; button: number };

/**
 * What the Chats screens need from the app they're mounted in. The Web app gives its own
 * (`apps/web/src/components/chats/screens-host.ts`); an editor extension or a standalone app later
 * gives theirs. Paths are under the current Nest's API, such as `/chats/threads`. More joins it as
 * the screens need it: opening an item, placing a tab, reading a setting.
 */
export type ChatsHost = {
  /** Reads `path`, checked with `guard`; a failure throws the app's own error. */
  get<T>(path: string, guard: (value: unknown) => value is T, signal: AbortSignal): Promise<T>;
  /** Posts `body` to `path` as JSON, its answer checked with `guard`; a failure throws the app's own error. */
  post<T>(path: string, body: object, guard: (value: unknown) => value is T): Promise<T>;
  /** Sends `body` as JSON to `path` with PATCH and checks the response with `guard`. */
  patch<T>(path: string, body: object, guard: (value: unknown) => value is T): Promise<T>;
  /** Checks the DELETE response with `guard` and throws the app's error on failure. */
  delete<T>(path: string, guard: (value: unknown) => value is T): Promise<T>;
  /**
   * Posts `bytes` to `path` as they are, its answer checked with `guard`; a failure throws the app's
   * own error. `onProgress` gets how much has been sent, from 0 to 1.
   */
  postBytes<T>(
    path: string,
    bytes: Blob,
    guard: (value: unknown) => value is T,
    options?: ByteOptions,
  ): Promise<T>;
  /**
   * Follows the server-sent events at the path `path()` gives, read again each time the stream
   * opens anew, until closed. Each named event's data goes to its handler as sent.
   * Call `onConnection` with `true` whenever the stream opens and `false` on each error.
   */
  follow(
    path: () => string,
    events: Record<string, (data: string) => void>,
    onConnection?: (open: boolean) => void,
  ): { close(): void };
  /** Returns the raw file URL for an `<img>` given a Nest path. */
  fileUrl(path: string): string;
  /**
   * Returns the first-page preview URL for a PDF at a Nest path, or null if no preview is available.
   * Abort `signal` to cancel the request.
   */
  pdfPicture(path: string, signal: AbortSignal): Promise<string | null>;
  /**
   * Opens the item at the Nest path, at the heading or line `hash` names, if any. `click` decides
   * whether it opens in a new tab.
   */
  openFile(path: string, click: OpenClick, hash?: string): void;
  /** The address of the item at the Nest path, for a link's `href`. */
  itemAddress(path: string, hash: string): string;
};
