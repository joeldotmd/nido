/**
 * What the engine needs from Nido, given to it when it's made. The engine never imports an app:
 * the Chats service builds this port on Core, and another host could build it on Nido's API.
 * Moving files to the trash, restoring them, and Chats' settings join it with the features that
 * use them.
 */
export interface ChatsHost {
  /**
   * Writes a chat's transcript through Core's one transcript writer: a new file gets its `nido:`
   * block from the first write, an existing one keeps it and its owner, and readers see the old
   * file or the new one. The write shows as a normal change in the Nest.
   *
   * @param nestId The registered ID of the Nest the chat belongs to.
   * @param path The transcript's path from the Nest's top folder, with `/`.
   * @param text The whole Markdown file, without the `nido:` block.
   */
  writeTranscript(
    nestId: string,
    path: string,
    text: string,
  ): Promise<{ id: string; created: boolean }>;
  /**
   * Creates a missing folder and numbers duplicate names, as in `photo (2).png`.
   * Returns the saved file's path relative to the Nest root.
   *
   * @param folder Path relative to the Nest root, with `/` as the separator.
   */
  addFile(
    nestId: string,
    folder: string,
    name: string,
    bytes: AsyncIterable<Uint8Array>,
  ): Promise<string>;
  /**
   * The top folder of the Nest with this registered ID, where its chats' transcripts are. Throws
   * when no Nest has it.
   */
  nestFolder(nestId: string): Promise<string>;
  /** This computer's Chats state folder, from Core's `chatsStateFolder()`. */
  readonly stateFolder: string;
  /** The item address of a file or folder inside a Nest, or null when it's in none. */
  itemAddress(path: string): Promise<string | null>;
  /** The path of the item at `address`, or null when no Nest has it. */
  itemPath(address: string): Promise<string | null>;
}
