import { cn, Tooltip, TooltipTrigger } from "@nido/ui";
import { createContext, use, useState, type ComponentProps, type ReactNode } from "react";
import { isPageName, isPathLink, linkedItem, nameOf } from "../client";
import {
  ItemLinks,
  ItemWithTip,
  openOn,
  TIP_IN_TEXT,
  TipContent,
  type ItemLinkActions,
} from "./ItemParts";
import { TextCard } from "./TextCards";

/** The parts of an HTML tree the replies' own steps read: elements, attributes and children. */
export type HtmlNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
  value?: string;
  /** Where it was in the Markdown it came from. */
  position?: { end: { offset?: number } };
};

/** Marks a path link on its way through the address checks, with the path as written after it. */
const PUT_ASIDE = "/?nido-item=";
/** The same for a path link alone on its line, which shows as a card when it leads to a Page. */
const ALONE = "/?nido-card=";
/**
 * The same while nothing ends its line. In a reply that's still coming in, text can follow there, so
 * it isn't a card yet: turning back into a link would make the reply jump.
 */
const ALONE_SO_FAR = "/?nido-card-so-far=";

/**
 * Puts each link written as a path aside under an address the checks leave as it is. They would
 * block `notes.md`, drop `file.ts:12` and lose the `..` of `../notes.md`. Every other link goes
 * through the checks unchanged.
 */
export function pathLinks() {
  function visit(node: HtmlNode, inBlock: boolean, text: string) {
    const own = inBlock || KEEPS_LINKS.has(node.tagName ?? "");
    node.children?.forEach((child, index, line) => {
      const href = child.tagName === "a" ? child.properties?.href : undefined;
      if (child.properties && typeof href === "string" && isPathLink(href)) {
        const alone =
          !own && node.tagName === "p" && endsLine(line[index - 1]) && startsLine(line[index + 1]);
        const lineEnds = text.includes("\n", child.position?.end.offset);
        const mark = !alone ? PUT_ASIDE : lineEnds ? ALONE : ALONE_SO_FAR;
        child.properties.href = mark + encodeURIComponent(href.toWellFormed());
      }
      visit(child, own, text);
    });
  }
  return (tree: HtmlNode, file: unknown) => visit(tree, false, String(file));
}

/** Links in these stay links, so a list of links stays a list. */
const KEEPS_LINKS = new Set(["li", "blockquote", "table"]);

/** Whether a new line starts after `node`, or nothing is before it. */
const endsLine = (node: HtmlNode | undefined) =>
  node === undefined || node.tagName === "br" || /(?:^|\n)[ \t]*$/u.test(node.value ?? "x");
/** Whether the line ends before `node`, or nothing is after it. */
const startsLine = (node: HtmlNode | undefined) =>
  node === undefined || node.tagName === "br" || /^[ \t]*(?:\n|$)/u.test(node.value ?? "x");

/** Whether the reply is still coming in. */
export const Streaming = createContext(false);

/** A Markdown file is a Page, and a folder linked on its own line is most often one. */
const looksLikePage = (path: string) => isPageName(path) || !nameOf(path).includes(".");

const linkClass = "wrap-anywhere font-medium text-primary underline";

/**
 * A link in a reply. A web link opens in a browser tab. A link written as a path opens its item in
 * Nido, as links on a Page do: Ctrl, ⌘ or a middle click opens a new tab, and Shift or Alt is left
 * to the browser. One that leaves the Nest opens nothing and says why.
 */
export function ReplyLink({
  href,
  className,
  children,
  node: _node,
  ...rest
}: ComponentProps<"a"> & { node?: unknown }) {
  const streaming = use(Streaming);
  const mark = [PUT_ASIDE, ALONE, ALONE_SO_FAR].find((each) => href?.startsWith(each));
  if (href !== undefined && mark !== undefined) {
    return (
      <PathLink
        written={[...new URLSearchParams(href.slice(1)).values()][0] ?? ""}
        alone={mark === ALONE || (mark === ALONE_SO_FAR && !streaming)}
      >
        {children}
      </PathLink>
    );
  }
  return (
    <a
      {...rest}
      className={cn(linkClass, className)}
      data-incomplete={href === "streamdown:incomplete-link"}
      data-streamdown="link"
      href={href}
      rel="noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

const OUTSIDE = "This link points outside the Nest.";

/** Opens nothing and says why: on hover and keyboard focus, and on a tap, a click or Enter. */
function OutsideLink({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild tapOpens closeOnClick={false} className={TIP_IN_TEXT}>
        <a
          className="nido-link-broken wrap-anywhere"
          role="link"
          aria-disabled
          aria-description={OUTSIDE}
          tabIndex={0}
          onClick={({ nativeEvent }) => {
            // `tapOpens` handles taps, and a second one closes the tooltip.
            const { pointerType } = nativeEvent as PointerEvent;
            if (pointerType !== "touch" && pointerType !== "pen") setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") setOpen(true);
          }}
        >
          {children}
        </a>
      </TooltipTrigger>
      <TipContent>{OUTSIDE}</TipContent>
    </Tooltip>
  );
}

function PathLink({
  written,
  alone,
  children,
}: {
  written: string;
  alone: boolean;
  children: ReactNode;
}) {
  const actions = use(ItemLinks);
  if (!actions?.places) return <span>{children}</span>;
  const item = linkedItem(written, actions.places);
  if (item.kind === "outside") {
    return actions.places.complete ? (
      <OutsideLink>{children}</OutsideLink>
    ) : (
      <span>{children}</span>
    );
  }
  const shown = { actions, path: item.path, hash: item.hash, children };
  return alone ? <LoneLink {...shown} /> : <InlineLink {...shown} />;
}

type ShownLink = { actions: ItemLinkActions; path: string; hash: string; children: ReactNode };

function InlineLink({ actions, path, hash, children }: ShownLink) {
  return (
    <ItemWithTip path={path} className={TIP_IN_TEXT}>
      {(item) => (
        <a className={linkClass} data-streamdown="link" {...openOn(actions, item.path, hash)}>
          {children}
        </a>
      )}
    </ItemWithTip>
  );
}

/**
 * A card when it leads to a Page or Collection; any other item stays a link.
 * Until the item is known, its name says which is likely, so most cards don't replace a link late.
 */
function LoneLink(link: ShownLink) {
  const { actions, path, hash } = link;
  return (
    <actions.Item path={path} read>
      {(item) =>
        (item.isPage ?? looksLikePage(path)) ? (
          <TextCard path={path} now={item.path} hash={hash} />
        ) : (
          <InlineLink {...link} />
        )
      }
    </actions.Item>
  );
}
