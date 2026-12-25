import { emitKeypressEvents } from "node:readline";
import { secondary } from "./style.js";

export type PagerOptions = {
  headerLines?: string[];
  startAt?: "top" | "bottom";
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
};

export function wrapPagerLines(lines: string[], columns: number): string[] {
  const width = Math.max(20, columns);
  return lines.flatMap((line) =>
    Bun.wrapAnsi(line, width, { hard: true, trim: false, wordWrap: false }).split("\n"),
  );
}

export function shouldPageOutput(
  bodyLines: string[],
  options: Pick<PagerOptions, "headerLines"> & {
    rows: number;
    columns: number;
  },
): boolean {
  const headerRows = wrapPagerLines(options.headerLines ?? [], options.columns).length;
  const bodyRows = wrapPagerLines(bodyLines, options.columns).length;
  return headerRows + bodyRows > options.rows;
}

export function canPageOutput(bodyLines: string[], options: PagerOptions = {}): boolean {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const rows = output.rows ?? 24;
  const columns = output.columns ?? 80;
  return (
    Boolean(input.isTTY) &&
    Boolean(output.isTTY) &&
    typeof input.setRawMode === "function" &&
    rows >= 6 &&
    shouldPageOutput(bodyLines, {
      headerLines: options.headerLines,
      rows,
      columns,
    })
  );
}

export async function displayPagedOutput(
  bodyLines: string[],
  options: PagerOptions = {},
): Promise<boolean> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const headerLines = options.headerLines ?? [];
  const canPage = canPageOutput(bodyLines, options);

  if (!canPage) {
    const all = [...headerLines, ...bodyLines];
    output.write(`${all.join("\n")}\n`);
    return false;
  }

  emitKeypressEvents(input);
  const wasRaw = Boolean(input.isRaw);
  let offset = 0;
  let bodyRows: string[] = [];
  let headerRows: string[] = [];
  let viewportHeight = 1;
  let closed = false;

  const recalculate = () => {
    const currentColumns = output.columns ?? 80;
    const currentRows = output.rows ?? 24;
    headerRows = wrapPagerLines(headerLines, currentColumns);
    bodyRows = wrapPagerLines(bodyLines, currentColumns);
    viewportHeight = Math.max(1, currentRows - headerRows.length - 1);
    const maxOffset = Math.max(0, bodyRows.length - viewportHeight);
    offset = Math.max(0, Math.min(offset, maxOffset));
  };

  recalculate();
  if (options.startAt !== "top") {
    offset = Math.max(0, bodyRows.length - viewportHeight);
  }

  const render = () => {
    recalculate();
    const maxOffset = Math.max(0, bodyRows.length - viewportHeight);
    const visible = bodyRows.slice(offset, offset + viewportHeight);
    const start = bodyRows.length === 0 ? 0 : offset + 1;
    const end = Math.min(bodyRows.length, offset + viewportHeight);
    const position =
      bodyRows.length > viewportHeight ? `  ${start}-${end} of ${bodyRows.length}` : "";

    output.write("\x1b[H\x1b[2J");
    if (headerRows.length > 0) output.write(`${headerRows.join("\n")}\n`);
    for (let index = 0; index < viewportHeight; index += 1) {
      output.write(`\x1b[K${visible[index] ?? ""}\n`);
    }
    output.write(
      `\x1b[K${secondary(`↑/↓ scroll · PgUp/PgDn · Home/End · q/Esc close${position}`)}`,
    );
    offset = Math.max(0, Math.min(offset, maxOffset));
  };

  output.write("\x1b[?1049h\x1b[?25l");
  input.setRawMode(true);
  input.resume();
  render();

  return await new Promise<boolean>((resolve) => {
    const cleanup = () => {
      if (closed) return;
      closed = true;
      input.off("keypress", onKeypress);
      output.off("resize", onResize);
      input.setRawMode(wasRaw);
      // We resume stdin for raw key handling above; always pause it again so
      // the pager cannot keep an otherwise-finished CLI process alive.
      input.pause();
      output.write("\x1b[?25h\x1b[?1049l");
      resolve(true);
    };

    const move = (amount: number) => {
      const maxOffset = Math.max(0, bodyRows.length - viewportHeight);
      offset = Math.max(0, Math.min(offset + amount, maxOffset));
      render();
    };

    function onKeypress(value: string, key: { name?: string; ctrl?: boolean; shift?: boolean }) {
      if (value === "q" || key.name === "escape" || (key.ctrl && key.name === "c")) {
        cleanup();
        return;
      }
      if (key.name === "up" || value === "k") move(-1);
      else if (key.name === "down" || value === "j") move(1);
      else if (key.name === "pageup" || value === "b") move(-viewportHeight);
      else if (key.name === "pagedown" || value === " ") move(viewportHeight);
      else if (key.name === "home" || value === "g") {
        offset = 0;
        render();
      } else if (key.name === "end" || value === "G") {
        offset = Math.max(0, bodyRows.length - viewportHeight);
        render();
      }
    }

    const onResize = () => render();
    input.on("keypress", onKeypress);
    output.on("resize", onResize);
  });
}
