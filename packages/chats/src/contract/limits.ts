// How big each part of the contract may get. The schemas refuse anything larger, so one runaway
// field from an agent can't fill the stream or the browser's memory. Lengths count JavaScript
// string units, as zod's `.max()` does.

export const ChatsLimits = {
  /** IDs, message keys and request IDs. */
  idChars: 128,
  /** Agent, model, effort and mode names, and other short labels. */
  labelChars: 200,
  /** A chat's title. */
  titleChars: 500,
  /** A step's title can hold a whole command line. */
  stepTitleChars: 4_000,
  /** A file path, an item address or a `~` path. */
  pathChars: 4_096,
  /** A file's name, without its folder. */
  fileNameChars: 255,
  /** Only the attachment route accepts files up to 20 MB. JSON limits stay separate. */
  attachmentBytes: 20 * 1_048_576,
  /** Longest side accepted from file headers and clients, in pixels or points. */
  dimension: 1_000_000,
  /** Samples per second sent to the speech model. */
  speechSampleRate: 16_000,
  /** Maximum per request, about 32s of mono 16-bit audio. */
  speechSoundBytes: 1_048_576,
  /** The service drops a dictation session after this long without sound. */
  speechSilenceMs: 60_000,
  /** Total size of unsent files, including uploads in progress. */
  attachmentsWaitingBytes: 1_024 * 1_048_576,
  /** Files in one message. */
  messageFiles: 10,
  /** A message can hold a whole pasted transcript, and a reply's text can be as long. */
  textChars: 1_048_576,
  /** One streamed piece of text in a live event. */
  textPieceChars: 65_536,
  /** A step's response is kept up to this many bytes of UTF-8. */
  stepResponseBytes: 1_048_576,
  /** Changed files counted on one turn. */
  filesPerTurn: 2_000,
  /** Timeline items in one window. */
  windowItems: 200,
  /** Favorites per Home, including hidden choices. */
  favorites: 100,
  /** Query length before removing accents. */
  searchChars: 1_000,
  /** Matches per page. The total counts every match in the chat. */
  searchMatches: 200,
  /** Context around a match, split equally between the two sides. */
  searchTextChars: 160,
  waitingTextChars: 200,
  /** Chats followed by one live stream. */
  streamThreads: 50,
  /**
   * The bytes a route's JSON body may take when it holds a message: the whole text with every
   * character escaped as `\uXXXX`, and room for the rest.
   */
  messageBodyBytes: 1_048_576 * 6 + 65_536,
} as const;
