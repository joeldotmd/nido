import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button, UiIcon, Dialog, DialogClose, DialogContent, DialogTitle } from "@nido/ui";
import {
  pageHasSettings,
  settingsCategory,
  type SettingsCategoryId,
  type SettingsSectionId,
} from "./settings-categories";
import { SettingsBlockBanner } from "./SettingsBlockBanner";
import { SettingsSection } from "./SettingsSection";
import { SettingsCategoryList, SettingsSidebar } from "./SettingsSidebar";
import { SourceLimitPairProvider } from "./use-source-limit-pair";
import { readLastSettingsCategory, rememberSettingsCategory } from "./last-settings-category";
import type { SettingsPlace } from "./settings-window-context";
import { useMediaQuery } from "@/components/nido/use-media-query";

/** Below Tailwind's `sm`: the window fills the screen and shows the list or one page. */
const PHONE = "(max-width: 639px)";

/** The list's row for a category, on a phone. */
const categoryRow = (list: HTMLElement | null, id: SettingsCategoryId) =>
  list?.querySelector<HTMLElement>(`[data-category="${id}"]`) ?? null;

function CloseButton() {
  return (
    <DialogClose asChild>
      <Button variant="ghost" size="icon-sm" aria-label="Close settings">
        <UiIcon icon="ui.action.close" />
      </Button>
    </DialogClose>
  );
}

/**
 * With `place`, Settings opens at the given section and focuses its heading. Otherwise, it
 * opens on the last category this browser showed, or General the first time. The sidebar
 * and page scroll separately. The shadcn Dialog keeps focus inside and restores it on close.
 *
 * On a phone, Settings starts on the category list unless you pass `place`. Choosing a
 * category moves focus to the back arrow. Going back returns focus to that category’s row.
 */
export function SettingsWindow({
  place,
  onClose,
}: {
  /** The category and section to open. On a phone, this skips the category list. */
  place?: SettingsPlace;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState<SettingsCategoryId>(
    () => place?.category ?? readLastSettingsCategory(),
  );
  // Set by the sidebar. The layout effect scrolls to it once the page has rendered. The page's
  // `scroll-smooth` makes the scroll smooth, and the shared reduced-motion rule makes it instant.
  const [jump, setJump] = useState<{ section: SettingsSectionId | null } | null>(null);
  // The window opens from a shortcut or the sidebar, not a `DialogTrigger`, so the dialog doesn't know
  // where focus came from.
  const [opener] = useState(() => document.activeElement);
  const pageRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const headings = useRef(new Map<SettingsSectionId, HTMLElement>());
  const headingId = useId();
  const category = settingsCategory(categoryId);
  const phone = useMediaQuery(PHONE);
  // On a phone, show the list first unless a section was requested.
  const [onList, setOnList] = useState(place === undefined);
  const backRef = useRef<HTMLButtonElement>(null);
  // Set when the phone's list or page has just replaced the other, so focus can follow.
  const [moved, setMoved] = useState(false);

  useLayoutEffect(() => {
    if (!jump) return;
    const heading = jump.section && headings.current.get(jump.section);
    if (heading) {
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
    } else {
      pageRef.current?.scrollTo({ top: 0 });
    }
  }, [jump]);

  useLayoutEffect(() => {
    if (!moved) return;
    setMoved(false);
    if (!onList) backRef.current?.focus();
    else categoryRow(navRef.current, categoryId)?.focus();
  }, [moved, onList, categoryId]);

  function selectCategory(id: SettingsCategoryId) {
    setCategoryId(id);
    rememberSettingsCategory(id);
    setJump({ section: null });
  }

  function selectSection(id: SettingsCategoryId, section: SettingsSectionId) {
    setCategoryId(id);
    rememberSettingsCategory(id);
    setJump({ section });
  }

  // The page's sides: narrower on a phone, where it has the screen's width.
  const inset = phone ? "px-4" : "px-6";
  const page = (
    <>
      {/* Why nothing can be saved shows once, above every page, not under each control. */}
      {/* The two Source mode limits are checked and saved together; leaving the page drops
      what wasn't saved, as for any other field. */}
      <SourceLimitPairProvider page={categoryId}>
        <SettingsBlockBanner className={`${inset} pb-3`}>
          {/* Use `relative` to position screen reader labels inside the scrolling page. Otherwise, they
          increase the window’s scroll height and choosing a section scrolls the whole window. */}
          <div
            ref={pageRef}
            className={`relative min-h-0 flex-1 space-y-8 overflow-y-auto scroll-smooth ${inset} pb-6`}
          >
            {category.Body && <category.Body />}
            {category.sections.map((section) => (
              <SettingsSection
                key={section.id}
                section={section}
                headingRef={(element) => {
                  if (element) headings.current.set(section.id, element);
                  else headings.current.delete(section.id);
                }}
              />
            ))}
          </div>
        </SettingsBlockBanner>
      </SourceLimitPairProvider>
      {/* One note under each page with settings, not under the sidebar. */}
      {pageHasSettings(category) && (
        <p className={`text-ui-sm text-muted-foreground border-t ${inset} py-2 text-left`}>
          Changes are saved automatically and applied instantly.
        </p>
      )}
    </>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        // Focus the requested section or the current category in the sidebar or phone list.
        onOpenAutoFocus={(event) => {
          const heading = place && headings.current.get(place.section);
          heading?.scrollIntoView({ block: "start", behavior: "instant" });
          const current = heading
            ? heading
            : phone
              ? categoryRow(navRef.current, categoryId)
              : navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
          if (!current) return;
          event.preventDefault();
          current.focus({ preventScroll: heading !== undefined });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener instanceof HTMLElement) opener.focus();
        }}
        className="h-[min(40rem,calc(100dvh-2rem))] w-[min(56rem,calc(100vw-2rem))] max-w-none grid-cols-[13rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-dvh max-sm:w-screen max-sm:translate-x-0 max-sm:translate-y-0 max-sm:grid-cols-1 max-sm:rounded-none max-sm:border-0 max-sm:shadow-none sm:max-w-none"
      >
        {phone ? (
          onList ? (
            <nav ref={navRef} aria-label="Settings categories" className="flex min-h-0 flex-col">
              <header className="flex items-center justify-between gap-4 pt-4 pr-3 pb-2 pl-4">
                <DialogTitle className="nido-settings-page-title text-ui-heading">
                  Settings
                </DialogTitle>
                <CloseButton />
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
                <SettingsCategoryList
                  onSelectCategory={(id) => {
                    selectCategory(id);
                    setOnList(false);
                    setMoved(true);
                  }}
                />
              </div>
            </nav>
          ) : (
            <section aria-labelledby={headingId} className="flex min-h-0 flex-col">
              {/* The window keeps its name while a page shows. */}
              <DialogTitle className="sr-only">Settings</DialogTitle>
              <header className="flex items-center gap-2 px-3 pt-4 pb-2">
                <Button
                  ref={backRef}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="All settings"
                  onClick={() => {
                    setOnList(true);
                    setMoved(true);
                  }}
                >
                  <UiIcon icon="ui.navigation.back" />
                </Button>
                {/* The size of "Settings" on the list and of the page's section headings. */}
                <h3
                  id={headingId}
                  className="nido-settings-page-title text-ui-heading flex-1 leading-none"
                >
                  {category.label}
                </h3>
                <CloseButton />
              </header>
              {page}
            </section>
          )
        ) : (
          <>
            <nav
              ref={navRef}
              aria-label="Settings categories"
              className="bg-sidebar text-sidebar-foreground min-h-0 overflow-y-auto border-r px-2.5 py-4"
            >
              <DialogTitle className="px-2 pb-3 leading-[var(--type-ui-line)]">
                Settings
              </DialogTitle>
              <SettingsSidebar
                selected={categoryId}
                onSelectCategory={selectCategory}
                onSelectSection={selectSection}
              />
            </nav>
            <section aria-labelledby={headingId} className="flex min-h-0 flex-col">
              <header className="flex items-center justify-between gap-4 px-6 pt-4 pb-2">
                <h3 id={headingId} className="nido-settings-page-title">
                  {category.label}
                </h3>
                <CloseButton />
              </header>
              {page}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
