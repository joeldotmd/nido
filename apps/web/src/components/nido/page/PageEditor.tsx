import { UiIcon } from "@nido/ui";
import { useLocation } from "@tanstack/react-router";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { baseName } from "@/lib/nest-path";
import { useSettings } from "@/settings/settings-context";
import { openButtonHandlers, useOpenInWorkspace } from "../open-item";
import { tabPart, useTabPart } from "../tab-places";
import { useWorkspace, type TabTarget } from "../workspace-context";
import { CalloutKindMenu } from "./CalloutKindMenu";
import { CodeView } from "./code-view";
import { CursorBlock } from "./cursor-block";
import { KeptScrollPlace } from "./kept-scroll-place";
import { LinkBox, type LinkBoxResult, type LinkBoxStart } from "./LinkBox";
import type { ItemSummary } from "@nido/core/content-contract";
import type { ComponentProps } from "react";
import {
  applyLinkBox,
  linkBoxAt,
  pageLinkAt,
  type LinkBoxPlace,
  type PageLinkWrite,
} from "./link-box-edit";
import { LinkedItemIcon, LinkPopup, type LinkAnchor, type LinkPlace } from "./LinkPopup";
import { SourcePickerHost } from "./SourcePickerHost";
import { LinkTint, tintedLink, tintLink, type LinkRange } from "./link-tint";
import { MarkdownTyping } from "./markdown-typing";
import {
  allowed,
  isWebAddress,
  linkAnchor,
  linkPlace,
  linkRange,
  removeLink,
} from "./page-link-popup";
import { pageExtensions } from "./page-schema";
import { useKeptPairToasts } from "./kept-pair-toasts";
import { NotSavedTags } from "./NotSavedTags";
import { LINK_BOX_EVENT, PageKeys } from "./page-keys";
import { PhoneBar } from "./PhoneBar";
import { SelectionToolbar } from "./SelectionToolbar";
import { TableMenus } from "./TableMenus";
import { PageTyping } from "./page-typing";
import { SlashMenu } from "./slash-menu";
import { closePageSearch, PageSearchMenu } from "./page-search-menu";
import { PageSearchPopup } from "./PageSearchPopup";
import { useLinkToPage, usePageSearch } from "./use-page-search";
import { SlashMenuPopup } from "./SlashMenuPopup";
import { TableCellView } from "./table-cell-view";
import { usePageSaving, type PageSaving } from "./use-page-saving";

const extensions = [
  ...pageExtensions(CodeView),
  PageTyping,
  PageKeys,
  MarkdownTyping,
  CursorBlock,
  KeptScrollPlace,
  TableCellView,
  LinkTint,
  SlashMenu,
  PageSearchMenu,
];

/** The address's `#…` each tab's Page last scrolled to, so showing the tab again doesn't. */
const fragmentPlaces = tabPart<string>();

/** Scrolls to the heading or block `id` names inside `root`; false when there is none. */
function scrollToFragment(root: HTMLElement, id: string) {
  const escaped = CSS.escape(id);
  const target = root.querySelector(`[id="${escaped}"], [data-block-id="${escaped}"]`);
  if (!target) return false;
  target.scrollIntoView({ block: "start" });
  // Blocks drawn only near the screen (`content-visibility`) take their real height once there,
  // which moves the target; a second scroll a frame later lands on it.
  requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
  return true;
}

/** The Page link that `event` happened on, if any. */
function linkAt(event: MouseEvent): HTMLAnchorElement | null {
  return event.target instanceof Element ? event.target.closest("a[data-link]") : null;
}

/** A link's popup: where the link goes, where it sits, and what its actions do. */
type OpenPopup = {
  place: LinkPlace;
  anchor: LinkAnchor;
  /** Where the link lay in the Page when the popup opened. The tint keeps it in place after that. */
  range: LinkRange;
  open: () => void;
  /** Null when the Page can't change the link, such as a read-only Page or a quote. */
  remove: (() => void) | null;
  /** Opens the Link box on the link; null where `remove` is. */
  edit: (() => void) | null;
  /** Opened by a tap: the page isn't focused afterwards, so the on-screen keyboard stays closed. */
  touch: boolean;
  /** A new popup for each click, so another link's popup takes focus as the first did. */
  key: number;
};

/** The Link box: what it starts with, where it writes, and where it sits. */
type OpenBox = LinkBoxPlace & { start: LinkBoxStart; anchor: LinkAnchor; key: number };

/**
 * What the Link box starts with for the link at `range`: its address, or for a link to an item
 * or a heading on the Page, its name as a chip with the icon its popup shows.
 */
function boxStart(view: EditorView, range: LinkRange): LinkBoxStart {
  const { state } = view;
  const attrs = range.wiki
    ? state.doc.nodeAt(range.from)?.attrs
    : state.doc
        .resolve(range.from + 1)
        .marks()
        .find((mark) => mark.type.name === "nidoLink")?.attrs;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  switch (attrs?.kind) {
    case "item": {
      const path = text(attrs.path);
      return { kind: "chip", icon: <LinkedItemIcon path={path} />, name: baseName(path) };
    }
    case "fragment": {
      const id = CSS.escape(text(attrs.href).slice(1));
      const target = view.dom.querySelector(`[id="${id}"], [data-block-id="${id}"]`);
      const name = target?.textContent?.trim() || text(attrs.href).slice(1);
      return { kind: "chip", icon: <UiIcon icon="nido.link.heading" />, name };
    }
    default: {
      const href = text(attrs?.rawHref) || text(attrs?.href);
      return href === "" ? { kind: "empty" } : { kind: "address", href };
    }
  }
}

/** Under the first line of the text from `from` to `to`, lined up with its start. */
function textAnchor(view: EditorView, from: number, to: number): LinkAnchor {
  return {
    getBoundingClientRect() {
      const start = view.coordsAtPos(from);
      const end = view.coordsAtPos(to, -1);
      const right = end.top === start.top ? Math.max(end.left, start.left) : start.left;
      return new DOMRect(start.left, start.top, right - start.left, start.bottom - start.top);
    },
    contextElement: view.dom,
  };
}

/** A web link opens in a new browser tab, without telling the site which page it came from. */
const openWeb = (href: string) => window.open(href, "_blank", "noopener,noreferrer");

/** An item link's route, and the item for its tab. */
function itemOf(link: HTMLAnchorElement | null): { route: string; target: TabTarget } | null {
  const route = link?.dataset.link === "item" ? link.dataset.route : undefined;
  if (!link || !route) return null;
  return { route, target: { id: link.dataset.itemId ?? null, path: link.dataset.path } };
}

/**
 * A Page's content in Tiptap. With `saving`, paragraphs and headings can be typed in, and what's
 * typed saves itself (`usePageSaving`); without, or for a Page Nido can't write, it's read-only.
 * New content, such as a change on disk, replaces what's shown in place, so the scroll stays.
 * A click or tap on a link shows its popup (`LinkPopup`): where it goes, Open, and Remove where the
 * Page can change it; a tap leaves the on-screen keyboard closed. A link another app opens, such as
 * `tel:`, gets no popup. Open on a link to an item opens it in the current tab (or a new one with
 * `editor.openInNewTab` on), and Ctrl+click, ⌘+click or a middle-click opens it in a new tab
 * without the popup. A web link opens in a new browser tab, from Open or those clicks. Shift+click
 * is left to the browser. A link within the Page scrolls to its place, as does the address's `#…`
 * when the Page opens, but not when its tab, keyed `tabKey`, shows again: the page's scroll is
 * kept then. Its blocks are the page's scroll anchors (`useTabScroll`). "/" in an empty block
 * opens the "/" menu (`SlashMenuPopup`).
 */
export function PageEditor({
  content,
  tabKey,
  saving = null,
}: {
  content: JSONContent;
  tabKey: string;
  saving?: PageSaving | null;
}) {
  const open = useOpenInWorkspace();
  const hash = useLocation({ select: (location) => location.hash });
  const { snapshot } = useSettings();
  const spellcheck = String(snapshot?.values["pages.checkSpelling"] ?? true);
  // The editor starts empty. Given the content up front, Tiptap draws the whole Page, then draws
  // it again when `EditorContent` mounts and adds the node views.
  const editor = useEditor({
    editable: false,
    extensions,
    // The editor kit's Markdown typing stays off; the Page's own is `MarkdownTyping`.
    enableInputRules: false,
    enablePasteRules: false,
    // A swipe across the Page opens the sidebar, as before it could be typed in. `useEditor` hands
    // changed options to the editor, so a change to `pages.checkSpelling` reaches an open Page.
    editorProps: {
      attributes: { "data-scroll-anchors": "", "data-swipe-through": "", spellcheck },
    },
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
  });
  const fragmentPlace = useTabPart(fragmentPlaces, tabKey);
  const [keptFragment] = useState(() => fragmentPlace.kept() ?? "");
  const scrolledTo = useRef(keptFragment);
  const [popup, setPopup] = useState<OpenPopup | null>(null);
  const [box, setBox] = useState<OpenBox | null>(null);
  // Whether the Link box is open, for the popup's close, which comes right after its Edit opens it.
  const boxOpen = useRef(false);
  const pointerType = useRef("mouse");
  const popupCount = useRef(0);

  // Content goes in from a layout effect, which runs after `EditorContent` has mounted, so the
  // node views are in place, and before the browser paints, so no empty frame shows. The node
  // views are plain DOM, so drawing them there is safe. A React node view would call `flushSync`,
  // which React refuses inside an effect.
  usePageSaving(editor, content, saving);
  useKeptPairToasts(editor);

  // A change that takes the link away, such as one from outside the app, takes its popup with it.
  // The tint follows the link through every change, so the popup goes only once the tint has. A
  // save's answer that leaves the link where it is keeps the popup open.
  // The Link box on a link or selected text goes the same way.
  useEffect(() => {
    const closeIfGone = () => {
      if (tintedLink(editor.state) !== null) return;
      setPopup(null);
      if (!boxOpen.current) return;
      // Closed as Escape closes it, so the next popup closes as usual too.
      boxOpen.current = false;
      setBox(null);
      requestAnimationFrame(() => editor.view.focus());
    };
    editor.on("transaction", closeIfGone);
    return () => {
      editor.off("transaction", closeIfGone);
    };
  }, [editor]);

  useEffect(() => {
    if (hash === "" || scrolledTo.current === hash) return;
    if (scrollToFragment(editor.view.dom, hash)) scrolledTo.current = hash;
  }, [editor, hash, content]);
  // Kept as the Page goes, when its tab is surely open: a Page drawn from the cache scrolls to its
  // `#…` before the page above it has placed its tab, when keeping does nothing.
  useEffect(
    () => () => {
      if (scrolledTo.current !== "") fragmentPlace.keep(scrolledTo.current);
    },
    [fragmentPlace],
  );

  // A middle-click on an item link opens it in a new tab, as `openButtonHandlers` does for rows.
  const middleClick = (item: { route: string; target: TabTarget }) =>
    openButtonHandlers(() => open(item.target, { href: item.route }, { newTab: true }));

  /** The popup for `link`, or null for a link that has none. */
  function popupFor(link: HTMLAnchorElement): OpenPopup | null {
    const { view } = editor;
    const place = linkPlace(link, view.dom);
    const range = linkRange(view, link);
    if (!place || !range) return null;
    const removal = removeLink(view.state, range);
    const removable = editor.isEditable && removal.docChanged && allowed(view.state, removal);
    popupCount.current += 1;
    return {
      key: popupCount.current,
      place,
      anchor: linkAnchor(link),
      range,
      touch: pointerType.current === "touch",
      open() {
        if (place.kind === "web") openWeb(place.href);
        else if (place.kind === "heading") follow(link);
        else if (place.kind === "item") {
          const item = itemOf(link);
          if (item) open(item.target, { href: item.route });
        }
      },
      remove: removable ? removeTinted : null,
      edit: removable ? () => openBox({ range, link: range, withText: false }) : null,
    };
  }

  /** Opens the Link box at `place`, tinting the link or the text it writes on. */
  function openBox(place: LinkBoxPlace) {
    const { view } = editor;
    const { from, to } = place.range;
    popupCount.current += 1;
    boxOpen.current = true;
    // The tint follows the link, the text or the empty place through every change until Apply.
    // It goes on first: the box takes the focus as it shows, and the Page's change on losing it
    // would otherwise find no tint and close the box (`closeIfGone`).
    view.dispatch(
      tintLink(view.state.tr, place.link ?? { from, to, wiki: false, selection: true }),
    );
    // Shown at once, before the key that opened it returns, so its field has the focus before the
    // next key comes in: a letter typed right after Ctrl/⌘+K goes into the box, not the Page.
    flushSync(() => {
      setPopup(null);
      setBox({
        ...place,
        start: place.link ? boxStart(view, place.link) : { kind: "empty" },
        anchor: textAnchor(view, from, to),
        key: popupCount.current,
      });
    });
  }

  /**
   * Writes what the Link box holds where it lies now, as the tint followed it (the Page may have
   * changed since it opened), then closes it. Null leaves the link as it was.
   */
  function applyBox(result: LinkBoxResult) {
    const { view } = editor;
    const open = box;
    const now = tintedLink(view.state);
    closeBox();
    if (!open || !result || !now) return;
    const range = { from: now.from, to: now.to };
    const link = open.link ? { ...range, wiki: now.wiki } : null;
    const change = applyLinkBox(view.state, { range, link, ...result });
    if (change.docChanged && allowed(view.state, change)) view.dispatch(change);
  }

  /**
   * Writes the link to the Page picked in the Link box once it's known (a Page without an ID gets
   * one first) where the tint has followed the box's place, with the text typed for it, if any.
   */
  function linkBoxToPage(write: Promise<PageLinkWrite>, text: string | null) {
    const { view } = editor;
    const open = box;
    boxOpen.current = false;
    setBox(null);
    void write.then(
      (link) => {
        const now = tintedLink(view.state);
        closeBox();
        if (!open || !now) return;
        const range = { from: now.from, to: now.to };
        const place = { range, link: open.link ? { ...range, wiki: now.wiki } : null };
        const change = applyLinkBox(view.state, { ...place, ...link, text });
        if (change.docChanged && allowed(view.state, change)) view.dispatch(change);
      },
      () => closeBox(),
    );
  }

  /**
   * Puts the link to the Page picked in the Page search in place of the `[[` or `@` and the
   * letters at `typed`, once it's known; the tint follows them meanwhile.
   */
  function searchToPage(write: Promise<Required<PageLinkWrite>>, typed: LinkRange) {
    const { view } = editor;
    closePageSearch(editor);
    view.dispatch(tintLink(view.state.tr, typed));
    void write.then(
      (link) => {
        const now = view.isDestroyed ? null : tintedLink(view.state);
        if (now === null) return;
        view.dispatch(tintLink(view.state.tr, null));
        const change = pageLinkAt(view.state, now, link);
        if (allowed(view.state, change)) view.dispatch(change);
      },
      () => {
        if (!view.isDestroyed) view.dispatch(tintLink(view.state.tr, null));
      },
    );
  }

  function closeBox() {
    boxOpen.current = false;
    setBox(null);
    editor.view.dispatch(tintLink(editor.state.tr, null));
    requestAnimationFrame(() => editor.view.focus());
  }

  // Ctrl/⌘+K in the Page (`PageKeys`) opens the Link box where a link can go.
  useEffect(() => {
    const dom = editor.view.dom;
    const onAsk = () => {
      const place = editor.isEditable ? linkBoxAt(editor.state) : null;
      if (place) openBox(place);
    };
    dom.addEventListener(LINK_BOX_EVENT, onAsk);
    return () => dom.removeEventListener(LINK_BOX_EVENT, onAsk);
  });

  /** Removes the tinted link, where it lies now: the Page may have changed since the popup opened. */
  function removeTinted() {
    const { view } = editor;
    const now = tintedLink(view.state);
    if (!now) return;
    const removal = removeLink(view.state, now);
    if (removal.docChanged && allowed(view.state, removal)) view.dispatch(removal);
  }

  function showPopup(next: OpenPopup | null) {
    setPopup(next);
    editor.view.dispatch(tintLink(editor.state.tr, next?.range ?? null));
  }

  function closePopup() {
    // Its Edit opened the Link box, which keeps the tint and the focus.
    if (boxOpen.current) {
      setPopup(null);
      return;
    }
    const touch = popup?.touch ?? false;
    showPopup(null);
    // Focus goes back to the Page, with the cursor where the click put it, unless it went somewhere
    // else, such as another field, or the popup was opened by a tap.
    if (touch) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) editor.view.focus();
    });
  }

  /** Follows a link within the Page: scrolls to its place. */
  function follow(link: HTMLAnchorElement) {
    // The `href` holds the ID as Core decoded it. `link.hash` is the browser's encoding of that,
    // and decoding it again throws on a `%` in the ID.
    scrollToFragment(editor.view.dom, link.getAttribute("href")?.slice(1) ?? "");
  }

  function onClick(event: MouseEvent<HTMLDivElement>) {
    const link = linkAt(event);
    if (!link) return;
    const kind = link.dataset.link;
    const followed = event.ctrlKey || event.metaKey;
    if (!followed && !event.shiftKey && !event.altKey && event.button === 0) {
      const next = popupFor(link);
      if (next) {
        event.preventDefault();
        showPopup(next);
        return;
      }
    }
    if (kind === "broken") {
      event.preventDefault();
    } else if (kind === "fragment") {
      event.preventDefault();
      follow(link);
    } else if (kind === "external" && followed && isWebAddress(link.getAttribute("href") ?? "")) {
      // Another app's link, such as `tel:`, is left to the browser, which hands it to that app.
      event.preventDefault();
      openWeb(link.getAttribute("href") ?? "");
    } else if (kind === "item" && !event.shiftKey && !event.altKey) {
      const item = itemOf(link);
      if (!item) return;
      event.preventDefault();
      open(item.target, { href: item.route }, { gesture: event });
    }
  }

  return (
    // The links inside take the keyboard's Enter as a click, which this routes.
    <div
      onClick={onClick}
      onPointerDown={(event: PointerEvent) => {
        pointerType.current = event.pointerType;
      }}
      onAuxClick={(event) => {
        const link = linkAt(event);
        const item = itemOf(link);
        if (item) middleClick(item).onAuxClick(event);
        else if (
          link?.dataset.link === "external" &&
          event.button === 1 &&
          isWebAddress(link.getAttribute("href") ?? "")
        ) {
          event.preventDefault();
          openWeb(link.getAttribute("href") ?? "");
        }
      }}
      onMouseDown={(event) => {
        const link = linkAt(event);
        const item = itemOf(link);
        if (item) middleClick(item).onMouseDown(event);
        // A tap on a link that shows a popup doesn't focus the Page, so no keyboard opens.
        const tap = event.button === 0 && pointerType.current === "touch";
        if (link && tap && linkPlace(link, editor.view.dom)) event.preventDefault();
      }}
    >
      <EditorContent editor={editor} className="nido-page-content" />
      {saving && <NotSavedTags editor={editor} />}
      {saving && <SlashMenuPopup editor={editor} />}
      {saving && (
        <PageSearchHost
          editor={editor}
          saving={saving}
          onPick={(write, typed) => searchToPage(write, { ...typed, wiki: false })}
        />
      )}
      {saving && <SelectionToolbar editor={editor} hidden={popup !== null || box !== null} />}
      {saving && <TableMenus editor={editor} />}
      <SourcePickerHost editor={editor} />
      <CalloutKindMenu editor={editor} />
      {saving && <PhoneBar editor={editor} hidden={box !== null} />}
      {popup ? (
        <LinkPopup
          key={popup.key}
          place={popup.place}
          anchor={popup.anchor}
          onOpen={popup.open}
          onEdit={popup.edit ?? undefined}
          onRemove={popup.remove ?? undefined}
          onClose={closePopup}
        />
      ) : null}
      {box && saving ? (
        <SearchingLinkBox
          key={box.key}
          saving={saving}
          start={box.start}
          withText={box.withText}
          anchor={box.anchor}
          onApply={applyBox}
          onClose={closeBox}
          onPickPage={linkBoxToPage}
        />
      ) : box ? (
        <LinkBox
          key={box.key}
          start={box.start}
          withText={box.withText}
          anchor={box.anchor}
          onApply={applyBox}
          onClose={closeBox}
        />
      ) : null}
    </div>
  );
}

/** The Page search at the cursor of a Page that saves, from the Page at `saving`'s path. */
function PageSearchHost({
  editor,
  saving,
  onPick,
}: {
  editor: Editor;
  saving: PageSaving;
  onPick(write: Promise<Required<PageLinkWrite>>, typed: { from: number; to: number }): void;
}) {
  const { nest } = useWorkspace();
  const [query, setQuery] = useState<string | null>(null);
  const found = usePageSearch(query, saving.target.path);
  const linkTo = useLinkToPage(saving.target.path, saving.links);
  return (
    <PageSearchPopup
      editor={editor}
      found={found}
      nestName={nest.displayName}
      onQuery={setQuery}
      onPick={(page, typed) => onPick(linkTo(page), typed)}
    />
  );
}

/** The Link box of a Page that saves, finding Pages by the letters typed in it. */
function SearchingLinkBox({
  saving,
  onPickPage,
  ...box
}: Omit<ComponentProps<typeof LinkBox>, "pageSearch"> & {
  saving: PageSaving;
  onPickPage(write: Promise<PageLinkWrite>, text: string | null): void;
}) {
  const { nest } = useWorkspace();
  const [query, setQuery] = useState("");
  // The box lists Pages only for letters, so it never reads the Pages list.
  const found = usePageSearch(query === "" ? null : query, saving.target.path);
  const linkTo = useLinkToPage(saving.target.path, saving.links);
  return (
    <LinkBox
      {...box}
      pageSearch={{
        found,
        nestName: nest.displayName,
        onQuery: setQuery,
        onPick: (page: ItemSummary, text: string | null) => onPickPage(linkTo(page), text),
      }}
    />
  );
}
