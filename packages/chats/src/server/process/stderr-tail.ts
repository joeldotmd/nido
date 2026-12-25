/** How many of the agent's last stderr lines the engine keeps for error messages. */
export const stderrTailLines = 200;

/** A line longer than this is cut, so one endless line can't fill the engine's memory. */
export const stderrLineChars = 4_000;

/**
 * Keeps the last lines an agent wrote to stderr. They only go into an error message the user
 * asked for; they're never logged, since an agent may print anything there.
 */
export class StderrTail {
  readonly #decoder = new TextDecoder();
  readonly #lines: string[] = [];
  #partial = "";

  push(chunk: Uint8Array): void {
    const pieces = this.#decoder.decode(chunk, { stream: true }).split("\n");
    const last = pieces.pop() ?? "";
    for (const piece of pieces) this.#keep(this.#cut(this.#partial + piece));
    this.#partial = this.#cut(this.#partial + last);
  }

  /** The kept lines, oldest first, with an unfinished last line. */
  lines(): string[] {
    const lines = this.#partial === "" ? [...this.#lines] : [...this.#lines, this.#partial];
    return lines.slice(-stderrTailLines);
  }

  #cut(line: string): string {
    return line.length > stderrLineChars ? line.slice(0, stderrLineChars) : line;
  }

  #keep(line: string): void {
    this.#lines.push(line.endsWith("\r") ? line.slice(0, -1) : line);
    if (this.#lines.length > stderrTailLines) this.#lines.shift();
  }
}
