import { cn } from "@nido/ui";
import { createContext, use, type ComponentProps, type MouseEvent } from "react";
import { isPathLink, linkedItem, type ChatsHost, type LinkPlaces } from "../client";

/** The parts of an HTML tree the replies' own steps read: elements, attributes and children. */
export type HtmlNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
  value?: string;
};

/** Marks a path link on its way through the address checks, with the path as written after it. */
const PUT_ASIDE = "/?nido-item=";

/**
 * Puts each link written as a path aside under an address the checks leave as it is. They would
 * block `notes.md`, drop `file.ts:12` and lose the `..` of `../notes.md`. Every other link goes
 * through the checks unchanged.
 */
export function pathLinks() {
  function visit(node: HtmlNode) {
    const href = node.tagName === "a" ? node.properties?.href : undefined;
    if (node.properties && typeof href === "string" && isPathLink(href)) {
      node.properties.href = PUT_ASIDE + encodeURIComponent(href.toWellFormed());
    }
    node.children?.forEach(visit);
  }
  return (tree: HtmlNode) => visit(tree);
}

export type ItemLinkActions = Pick<ChatsHost, "openFile" | "itemAddress"> & {
  /** Null while the chat's folder or the Nest's isn't known yet. */
  places: LinkPlaces | null;
};

/** What links to items in the replies below need; without it they show as plain text. */
export const ItemLinks = createContext<ItemLinkActions | null>(null);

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
  if (href?.startsWith(PUT_ASIDE)) {
    return (
      <PathLink written={new URLSearchParams(href.slice(1)).get("nido-item") ?? ""}>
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

function PathLink({
  written,
  children,
}: {
  written: string;
  children: ComponentProps<"a">["children"];
}) {
  const actions = use(ItemLinks);
  if (!actions?.places) return <span>{children}</span>;
  const item = linkedItem(written, actions.places);
  if (item.kind === "outside") {
    return (
      <a
        className="nido-link-broken wrap-anywhere"
        role="link"
        aria-disabled
        tabIndex={0}
        title="This link points outside the Nest."
      >
        {children}
      </a>
    );
  }
  const open = (event: MouseEvent) => {
    event.preventDefault();
    actions.openFile(item.path, event, item.hash);
  };
  return (
    <a
      className={linkClass}
      data-streamdown="link"
      href={actions.itemAddress(item.path, item.hash)}
      onClick={(event) => {
        if (!event.shiftKey && !event.altKey) open(event);
      }}
      onAuxClick={(event) => {
        if (event.button === 1) open(event);
      }}
      onMouseDown={(event) => {
        // The middle button would start the browser's autoscroll.
        if (event.button === 1) event.preventDefault();
      }}
    >
      {children}
    </a>
  );
}
