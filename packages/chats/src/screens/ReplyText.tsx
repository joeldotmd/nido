import { UiIcon } from "@nido/ui";
import { createElement, memo, type ComponentProps } from "react";
import { defaultRehypePlugins, Streamdown, type Components, type ControlsConfig } from "streamdown";
import { codeBlock } from "./CodeBlock";
import { codeColors, streamingCodeColors } from "./code-colors";
import { pathLinks, ReplyLink, UnfinishedLine, type HtmlNode } from "./ReplyLink";
import { canKeep, keepingTrees, keptBlocks, keptRemarkPlugins } from "./kept-replies";

/**
 * Offer Copy for code and tables only when the clipboard is available. Browsers can withhold it on
 * insecure origins such as plain HTTP on a network address. Tables also support Download and Full
 * screen. Images have no Download.
 */
function controls(canCopy: boolean): ControlsConfig {
  return {
    code: { copy: canCopy, download: false },
    table: { copy: canCopy, download: true, fullscreen: true },
    image: false,
    mermaid: false,
  };
}
const withCopy = controls(true);
const withoutCopy = controls(false);

/** streamdown's icon at the size it asks for, drawn through one of Nido's icon roles. */
function roleIcon(role: ComponentProps<typeof UiIcon>["icon"]) {
  return function RoleIcon({ size = 16, className }: { size?: number; className?: string }) {
    return <UiIcon icon={role} size={size} className={className} />;
  };
}

/**
 * The icons of the buttons above. streamdown's other icons belong to the link dialog and to
 * diagrams, which replies don't show.
 */
const icons = {
  CopyIcon: roleIcon("ui.action.copy"),
  CheckIcon: roleIcon("ui.state.checked"),
  DownloadIcon: roleIcon("ui.viewer.download"),
  Maximize2Icon: roleIcon("ui.media.full-screen"),
  XIcon: roleIcon("ui.action.close"),
};

/**
 * Text blocks and table cells as plain elements, without streamdown's own classes, so a reply's
 * headings, lists, quotes, lines and inline code look the same as on a Page (`.nido-markdown`).
 * Each block that holds text takes its direction from its own first letters (`dir="auto"`).
 */
const ownDirection = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "ul",
  "ol",
  "li",
  "blockquote",
  "th",
  "td",
];
const plainTags = [...ownDirection, "hr", "strong", "thead", "tbody", "tr", "inlineCode"] as const;

function plain(tag: (typeof plainTags)[number]) {
  const element = tag === "inlineCode" ? "code" : tag;
  const dir = ownDirection.includes(tag) ? "auto" : undefined;
  return function Plain({
    className: _className,
    node: _node,
    ...rest
  }: ComponentProps<"p"> & { node?: unknown }) {
    return createElement(element, { dir, ...rest });
  };
}

/** Whether an address resolves to Nido's own origin over http(s); `data:` and `blob:` don't. */
function isOwnAddress(url: URL) {
  return (
    (url.protocol === "http:" || url.protocol === "https:") && url.origin === window.location.origin
  );
}

/**
 * A planted instruction could leak data in an image URL. Turn every image that isn't from Nido's
 * own address into a link, so nothing loads from another site until someone opens it. This runs
 * before `rehype-harden`, which would rewrite `//host/x` as Nido's own `/x`, so each address is
 * judged as written, resolved against the page's address.
 *
 * This includes images written as HTML, `<img>` or inside `<picture>`. Remove every `<source>` so
 * an image never loads another address through one. Use the image description or URL as link text.
 * Inside an existing link, such as a badge, keep only that text so the link retains its
 * destination. Leave incomplete `streamdown:` images to streamdown, which shows a placeholder.
 */
function externalImagesAsLinks() {
  function visit(node: HtmlNode, inLink: boolean): HtmlNode | null {
    if (node.type === "element" && node.tagName === "source") return null;
    if (node.type === "element" && node.tagName === "img") {
      const src = node.properties?.src;
      const alt = node.properties?.alt;
      let url: URL | null = null;
      try {
        url = typeof src === "string" && src !== "" ? new URL(src, window.location.href) : null;
      } catch {
        url = null;
      }
      if (url?.protocol === "streamdown:" || (url !== null && isOwnAddress(url))) return node;
      const href = url?.href ?? "";
      const text = { type: "text", value: typeof alt === "string" && alt !== "" ? alt : href };
      if (inLink) return text;
      return { type: "element", tagName: "a", properties: { href }, children: [text] };
    }
    const nested = inLink || (node.type === "element" && node.tagName === "a");
    if (node.children) {
      node.children = node.children.flatMap((child) => visit(child, nested) ?? []);
    }
    return node;
  }
  // unified passes the file as a second argument, so `visit` isn't the step itself.
  return (tree: HtmlNode) => {
    visit(tree, false);
  };
}

/**
 * streamdown's own steps, with two more: path links are put aside before `rehype-sanitize`, which
 * would drop `file.ts:12`, and images change just before `rehype-harden` checks the addresses.
 */
const { raw, harden, ...beforeHarden } = defaultRehypePlugins;
// A newer streamdown that renames the step would otherwise drop the address checks unnoticed.
if (raw === undefined || harden === undefined) {
  throw new Error("streamdown no longer names its rehype-raw or rehype-harden step.");
}
const rehypePlugins = [
  raw,
  pathLinks,
  ...Object.values(beforeHarden),
  externalImagesAsLinks,
  harden,
];
/** Reuse block boundaries and formatted HTML trees for finished replies. */
const keeping = {
  remarkPlugins: keptRemarkPlugins,
  rehypePlugins: keepingTrees(rehypePlugins),
  parseMarkdownIntoBlocksFn: keptBlocks,
};
const notKeeping = { rehypePlugins };

const plainComponents: Components = {
  ...Object.fromEntries(plainTags.map((tag) => [tag, plain(tag)])),
  a: ReplyLink,
};
// A long code block shows its first lines until it's opened; its Copy follows the same rule as
// every other Copy here.
const componentsWithCopy: Components = { ...plainComponents, code: codeBlock(true) };
const componentsWithoutCopy: Components = { ...plainComponents, code: codeBlock(false) };
// Keep the link settings stable across Streamdown renders.
const linkSafety = { enabled: false };
const plugins = { code: codeColors };
const streamingPlugins = { code: streamingCodeColors };

/**
 * An agent's reply as formatted Markdown, also while it streams: a half-written table, list or code
 * block shows as far as it has arrived, without flickering between plain and formatted text.
 * Headings, lists, quotes and lines look the same as on a Page. A table sits in a rounded box with
 * lines between its rows, as wide as the chat, and scrolls inside itself when it's wider; a code
 * block names its language and is colored as in the editor; above `LONG_CODE_LIMIT` characters it
 * shows its first 20 lines, at most 2,000 characters, until it's opened. Each paragraph, heading,
 * list item and table cell takes its direction from its own text, so Arabic and Hebrew read right
 * to left; code stays left to right. Web links open in a browser tab, and links written as paths open
 * their item in Nido, or show as its card when alone on a line (`ReplyLink`). Only images from
 * Nido's own address show; any other becomes a link. While the reply is still coming in (`streaming`), a growing code
 * block only has its new tail colored again; when it ends, every block is colored from scratch.
 * See `kept-replies.ts` for which finished replies can reuse their formatting.
 */
export const ReplyText = memo(function ReplyText({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const canCopy = "clipboard" in navigator;
  return (
    <div className="nido-markdown nido-reply">
      <UnfinishedLine value={streaming ? text.slice(text.lastIndexOf("\n") + 1) : ""}>
        <Streamdown
          controls={canCopy ? withCopy : withoutCopy}
          icons={icons}
          components={canCopy ? componentsWithCopy : componentsWithoutCopy}
          {...(streaming || !canKeep(text) ? notKeeping : keeping)}
          plugins={streaming ? streamingPlugins : plugins}
          linkSafety={linkSafety}
          lineNumbers={false}
          codeBlockMaxHeight={0}
          tableMaxHeight={0}
        >
          {text}
        </Streamdown>
      </UnfinishedLine>
    </div>
  );
});
