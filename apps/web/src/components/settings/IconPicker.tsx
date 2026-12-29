import {
  ICON_LIBRARIES,
  ICON_ROLES,
  resolveIconRole,
  type IconLibraryId,
  type IconRoleId,
} from "@nido/core/icon-roles";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { currentIconOverrides } from "@/components/icons/chosen-icons";
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Skeleton,
  IconArtwork,
  isIconDrawing,
  type IconIndexEntry,
  UiIcon,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@nido/ui";
import { TextSkeleton } from "@/components/nido/TextSkeleton";
import { cn } from "@/lib/utils";
import { saveIconOverride, SettingsSaveError } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { drawingKey, useIconCatalog, type IconCatalog } from "./icon-catalog";
import { useSettingsBlockId } from "./settings-block-context";
import { SettingsBlockBanner } from "./SettingsBlockBanner";
import { SettingsMessage } from "./SettingsMessage";
import { searchIcons, suggestIcons } from "./icon-search";

// Tiles render a batch at a time as the grid scrolls, so a broad search never draws thousands at
// once.
const BATCH_SIZE = 120;
const LOOK_AHEAD = "400px";

const tileGridClass = "grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-(--icon-grid-gap)";
const SKELETON_TILES = 24;

const libraryLabels: Record<IconLibraryId, string> = {
  hugeicons: "Hugeicons",
  lucide: "Lucide",
  solar: "Solar",
};

const countFormat = new Intl.NumberFormat("en");
const iconCount = (count: number) =>
  `${countFormat.format(count)} ${count === 1 ? "icon" : "icons"}`;

const tileSvgProps = {
  "aria-hidden": true,
  className: "shrink-0",
  style: { width: "var(--icon-tile-icon-size)", height: "var(--icon-tile-icon-size)" },
} as const;

type IconPickerProps = {
  role: IconRoleId;
  /** True while settings can't be saved; the Icons section shows why. */
  disabled: boolean;
};

/** A role's Change button and the dialog it opens to search every icon and pick one. */
export function IconPicker({ role, disabled }: IconPickerProps) {
  const [open, setOpen] = useState(false);
  const { title } = ICON_ROLES[role];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Change ${title}`} disabled={disabled}>
          Change
        </Button>
      </DialogTrigger>
      {/* The content unmounts on close, which drops the catalog and the search. */}
      <DialogContent className="flex h-[min(36rem,calc(100dvh-2rem))] flex-col gap-3 sm:max-w-2xl">
        <IconPickerBody role={role} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function IconPickerBody({ role, onDone }: { role: IconRoleId; onDone: () => void }) {
  const settings = useSettings();
  const { snapshot } = settings;
  const block = settingsSaveBlock(settings);
  const { title, keywords } = ICON_ROLES[role];
  const overrides = currentIconOverrides(snapshot);
  const current = resolveIconRole(role, [overrides]);
  const { state, retry } = useIconCatalog();
  const [query, setQuery] = useState("");
  // The box shows each typed character at once; the results follow when React has time.
  const deferredQuery = useDeferredValue(query);
  const [library, setLibrary] = useState<IconLibraryId | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messageId = useId();
  // The banner explains a block, instead of an older failure.
  const shownError = block ? null : error;

  async function save(entry: IconIndexEntry | undefined) {
    if (!snapshot) return;
    setSaving(true);
    setError(null);
    try {
      // The main name, never an old one; Solar picks keep the default styles.
      await saveIconOverride({
        theme: snapshot.values["appearance.interfaceIconTheme"],
        role,
        icon: entry ? { library: entry.library, name: entry.name } : null,
      });
      onDone();
    } catch (saveError) {
      setError(
        saveError instanceof SettingsSaveError
          ? saveError.message
          : "Unable to save the icon. Nothing was saved.",
      );
      setSaving(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-2 pr-8">
        <div className="min-w-0 flex-1">
          <DialogTitle>Choose icon: {title}</DialogTitle>
          <DialogDescription className="nido-settings-description mt-1 flex items-center gap-2">
            <UiIcon icon={role} />
            <span>
              Now: {libraryLabels[current.library]} {current.name}
            </span>
          </DialogDescription>
        </div>
        {overrides[role] && (
          <Button
            variant="ghost"
            size="sm"
            disabled={block !== null || saving}
            onClick={() => void save(undefined)}
          >
            Reset
          </Button>
        )}
      </div>
      {/* The picker covers the page, so it shows the window's banner too. */}
      <SettingsBlockBanner>
        <SettingsMessage id={messageId} error={shownError} />
        <Input
          type="search"
          autoFocus
          aria-label="Search icons"
          placeholder="Search icons"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div
          role="group"
          aria-label="Icon library"
          className="flex flex-wrap gap-(--icon-library-gap)"
        >
          {[undefined, ...ICON_LIBRARIES].map((choice) => (
            <Button
              key={choice ?? "all"}
              variant={library === choice ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={library === choice}
              onClick={() => setLibrary(choice)}
            >
              {choice ? libraryLabels[choice] : "All"}
            </Button>
          ))}
        </div>
        {state.status === "loading" && <IconTilesSkeleton />}
        {state.status === "failed" && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-3">
              <p>Unable to load the icons.</p>
              <Button variant="outline" size="sm" onClick={retry}>
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {state.status === "ready" && (
          <IconResults
            // A new search or library starts over at the first batch.
            key={`${library ?? "all"}:${deferredQuery}`}
            catalog={state.catalog}
            query={deferredQuery}
            library={library}
            keywords={keywords}
            current={current}
            disabled={block !== null || saving}
            errorId={shownError ? messageId : undefined}
            onPick={(entry) => void save(entry)}
          />
        )}
      </SettingsBlockBanner>
    </>
  );
}

type IconResultsProps = {
  catalog: IconCatalog;
  query: string;
  library: IconLibraryId | undefined;
  keywords: readonly string[];
  current: { library: IconLibraryId; name: string };
  disabled: boolean;
  /** The id of this picker's save failure, while it shows. */
  errorId: string | undefined;
  onPick: (entry: IconIndexEntry) => void;
};

function IconResults({
  catalog,
  query,
  library,
  keywords,
  current,
  disabled,
  errorId,
  onPick,
}: IconResultsProps) {
  const describedBy = useSettingsBlockId() ?? errorId;
  const searching = query.trim() !== "";
  const entries = useMemo(
    () =>
      searching
        ? searchIcons(catalog.index, query, library).map((match) => match.entry)
        : suggestIcons(catalog.index, keywords, library),
    [catalog, query, library, keywords, searching],
  );
  const [shown, setShown] = useState(BATCH_SIZE);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const more = shown < entries.length;

  useEffect(() => {
    const end = endRef.current;
    if (!more || !end) return;
    const observer = new IntersectionObserver(
      ([visible]) => {
        if (visible?.isIntersecting) setShown((count) => count + BATCH_SIZE);
      },
      { root: scrollRef.current, rootMargin: LOOK_AHEAD },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [more, shown]);

  const batches: IconIndexEntry[][] = [];
  for (let start = 0; start < Math.min(shown, entries.length); start += BATCH_SIZE) {
    batches.push(entries.slice(start, Math.min(start + BATCH_SIZE, shown)));
  }

  return (
    <>
      <p aria-live="polite" className="text-ui-sm text-muted-foreground">
        {searching ? iconCount(entries.length) : "Suggestions"}
      </p>
      <div
        ref={scrollRef}
        role="group"
        aria-label="Icons"
        aria-describedby={describedBy}
        className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2"
      >
        {searching && entries.length === 0 && (
          <p className="text-muted-foreground py-4">No icons match “{query.trim()}”.</p>
        )}
        {batches.map((batch, number) => (
          // Batches off screen skip layout and paint.
          <ul
            key={number}
            className={cn(
              tileGridClass,
              "[contain-intrinsic-size:auto_30rem] [content-visibility:auto]",
            )}
          >
            {batch.map((entry) => (
              <IconTile
                key={drawingKey(entry.library, entry.name)}
                entry={entry}
                drawing={catalog.drawings.get(drawingKey(entry.library, entry.name))}
                pressed={entry.library === current.library && entry.name === current.name}
                disabled={disabled}
                onPick={onPick}
              />
            ))}
          </ul>
        ))}
        {more && <div ref={endRef} className="h-px" />}
      </div>
    </>
  );
}

const nameLengths = [6, 8, 5, 7] as const;

/** The count line and tiles of icon and name, in place of the icons that are still loading. */
function IconTilesSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading icons"
      aria-busy="true"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
    >
      <div className="flex h-5 items-center">
        <Skeleton className="h-2.5 w-20" />
      </div>
      <div className={tileGridClass}>
        {Array.from({ length: SKELETON_TILES }, (_, index) => (
          <div
            key={index}
            className="rounded-control flex h-(--icon-tile-height) flex-col items-center justify-center gap-(--icon-tile-gap)"
          >
            <Skeleton className="rounded-small size-(--icon-tile-icon-size)" />
            <span className="text-ui-xs">
              <TextSkeleton length={nameLengths[index % nameLengths.length]!} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

type IconTileProps = {
  entry: IconIndexEntry;
  drawing: unknown;
  pressed: boolean;
  disabled: boolean;
  onPick: (entry: IconIndexEntry) => void;
};

function IconTile({ entry, drawing, pressed, disabled, onPick }: IconTileProps) {
  const label = `${entry.name}, ${libraryLabels[entry.library]}`;
  const source = { library: entry.library, name: entry.name };
  const artwork = isIconDrawing(drawing, entry.library)
    ? ({ kind: "drawing", source, drawing } as const)
    : undefined;
  return (
    <li>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        title={label}
        disabled={disabled || !artwork}
        onClick={() => onPick(entry)}
        className={cn(
          "nido-motion-fast rounded-control hover:bg-accent focus-visible:ring-ring flex h-(--icon-tile-height) w-full flex-col items-center justify-center gap-(--icon-tile-gap) outline-none focus-visible:ring-(length:--focus-ring-width) disabled:opacity-50",
          pressed && "bg-accent ring-primary ring-(length:--icon-tile-selected-ring-width)",
        )}
      >
        {/* One icon, in the role's resting look. */}
        {artwork && <IconArtwork artwork={artwork} active={false} svgProps={tileSvgProps} />}
        <span className="text-ui-xs text-muted-foreground w-full truncate px-(--icon-tile-text-padding-x)">
          {entry.name}
        </span>
      </button>
    </li>
  );
}
