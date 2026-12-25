import { Button, UiIcon } from "@nido/ui";
import {
  createElement,
  isValidElement,
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CodeBlock as StreamdownCodeBlock,
  CodeBlockCopyButton,
  defaultComponents,
  useIsCodeFenceIncomplete,
} from "streamdown";

/**
 * Above this many characters (50 KB of ASCII), a code block shows only its first lines until it's
 * opened.
 * Drawing a colored block is what's slow, not coloring it: when measured, drawing took
 * almost all the time, and WebKit took about twice as long as Chromium and Firefox.
 */
export const LONG_CODE_LIMIT = 50 * 1024;

/** How many lines a long block shows before it's opened. */
export const LONG_CODE_SHOWN_LINES = 20;

/**
 * At most this many characters show before it's opened, about 20 lines of 100 characters, so a
 * block of a few very long lines (minified code, one-line JSON) folds too.
 */
export const LONG_CODE_SHOWN_CHARACTERS = 2000;

const languagePattern = /language-([^\s]+)/;

/** The block's text, as streamdown reads it: a string child, or the string inside one element. */
function blockText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (isValidElement<{ children?: unknown }>(children)) {
    const inner = children.props.children;
    if (typeof inner === "string") return inner;
  }
  return "";
}

/** streamdown leaves out the newlines at the end of a block; the line count does the same. */
function withoutTrailingNewlines(code: string) {
  let end = code.length;
  while (end > 0 && code[end - 1] === "\n") end--;
  return code.slice(0, end);
}

/** The offset where the line after the first `count` lines starts, or the end. */
function endOfLines(code: string, count: number) {
  let at = -1;
  for (let line = 0; line < count; line++) {
    at = code.indexOf("\n", at + 1);
    if (at === -1) return code.length;
  }
  return at;
}

function countLines(code: string) {
  let lines = 1;
  for (let at = code.indexOf("\n"); at !== -1; at = code.indexOf("\n", at + 1)) lines++;
  return lines;
}

const lineCount = new Intl.NumberFormat("en-US");

/** The part of a long block shown before it's opened: its first lines, within a size. */
function foldedPart(code: string) {
  return code.slice(
    0,
    Math.min(endOfLines(code, LONG_CODE_SHOWN_LINES), LONG_CODE_SHOWN_CHARACTERS),
  );
}

/**
 * A long block: its header with Copy (which always copies the whole block), its first 20 lines
 * (at most 2,000 characters) fading out, then "Show all N lines"; opened, all of it, ending with
 * "Show fewer lines". While it streams in, it stays folded and the count rises. Only the part shown
 * is drawn and colored.
 */
export function LongCodeBlock({
  code,
  language,
  canCopy,
}: {
  code: string;
  language: string;
  canCopy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isIncomplete = useIsCodeFenceIncomplete();
  const block = useRef<HTMLDivElement>(null);
  const folding = useRef<ResizeObserver | null>(null);
  const whole = withoutTrailingNewlines(code);
  const lines = useMemo(() => countLines(whole), [whole]);
  const shown = open ? whole : foldedPart(whole);

  useEffect(() => () => folding.current?.disconnect(), []);

  function toggle() {
    setOpen(!open);
    folding.current?.disconnect();
    folding.current = null;
    const element = block.current;
    if (!open || !element || typeof ResizeObserver === "undefined") return;
    // Folding a tall block from its end would leave the reader far below it, so bring its top
    // back. Scrolling now would do nothing: the colored lines change in an effect after this
    // render, so wait until the block is short.
    const tall = element.offsetHeight;
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight >= tall) return;
      observer.disconnect();
      folding.current = null;
      element.scrollIntoView({ block: "start" });
    });
    observer.observe(element);
    folding.current = observer;
  }

  return (
    <div ref={block} className="nido-long-code" data-open={open || undefined}>
      <StreamdownCodeBlock
        code={shown}
        language={language}
        isIncomplete={isIncomplete}
        lineNumbers={false}
      >
        {canCopy ? <CodeBlockCopyButton code={whole} /> : null}
      </StreamdownCodeBlock>
      <div className="nido-long-code-toggle">
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={toggle}>
          <UiIcon icon={open ? "ui.action.show-less" : "ui.action.show-more"} />
          {open
            ? "Show fewer lines"
            : `Show all ${lineCount.format(lines)} ${lines === 1 ? "line" : "lines"}`}
        </Button>
      </div>
    </div>
  );
}

type CodeProps = ComponentProps<typeof defaultComponents.code>;

/**
 * A reply's code block: streamdown's own, or, above the size limit, a long block. Replies pass
 * inline code separately (`inlineCode`), so streamdown hands this component blocks only.
 */
export function codeBlock(canCopy: boolean) {
  return function CodeBlock(props: CodeProps) {
    const code = blockText(props.children);
    if (code.length <= LONG_CODE_LIMIT) return createElement(defaultComponents.code, props);
    const language = props.className?.match(languagePattern)?.[1] ?? "";
    return <LongCodeBlock code={code} language={language} canCopy={canCopy} />;
  };
}
