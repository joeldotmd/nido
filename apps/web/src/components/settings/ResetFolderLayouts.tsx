import type { NidoSettings } from "@nido/core/settings-contract";
import { SETTING_CHOICES } from "@nido/core/setting-choices";
import { useId, useRef, useState, type ReactNode } from "react";
import { useItemsByIds, useNests } from "@/api/content-queries";
import { InlineCode } from "@/components/nido/code/InlineCode";
import { LoadError } from "@/components/nido/LoadError";
import {
  Button,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@nido/ui";
import { saveErrorMessage, saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { SettingsMessage } from "./SettingsMessage";

type Layout = NidoSettings["contents.layout"];

const layoutLabel = (layout: Layout) =>
  SETTING_CHOICES["contents.layout"].find((choice) => choice.value === layout)?.label ?? layout;

/**
 * Shown while at least one folder has its own layout (`contents.folderLayouts`). Reset all removes
 * them all, so every folder follows the Layout setting again.
 */
export function ResetFolderLayouts() {
  const settings = useSettings();
  const layouts = settings.snapshot?.values["contents.folderLayouts"] ?? {};
  const entries = Object.entries(layouts);
  const block = settingsSaveBlock(settings);
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  // The button goes once nothing is left to reset, so focus moves to the Layout choice instead.
  const anchor = useRef<HTMLSpanElement>(null);
  const reset = useRef(false);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) {
      reset.current = false;
      setError(null);
    }
  }

  async function resetAll() {
    setResetting(true);
    setError(null);
    try {
      await saveSettings({}, ["contents.folderLayouts"]);
      reset.current = true;
      setOpen(false);
    } catch (saveError) {
      setError(saveErrorMessage(saveError));
    } finally {
      setResetting(false);
    }
  }

  return (
    <span ref={anchor} className="contents">
      {(entries.length > 0 || open) && (
        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={block !== null}>
              Reset selections
            </Button>
          </DialogTrigger>
          <DialogContent
            className="flex max-h-[min(36rem,calc(100dvh-2rem))] flex-col sm:max-w-xl"
            onCloseAutoFocus={(event) => {
              if (!reset.current) return;
              event.preventDefault();
              anchor.current
                ?.closest("section")
                ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
                ?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>Reset selections</DialogTitle>
              <DialogDescription className="nido-settings-description">
                These are the folders in which you manually selected the layout. Resetting will set
                them to the current global layout setting.
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nest</TableHead>
                    <TableHead>Folder</TableHead>
                    <TableHead>Layout</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <FolderLayoutRows entries={entries} />
                </TableBody>
              </Table>
            </div>
            <SettingsMessage id={errorId} block={block} error={error} />
            <DialogFooter>
              <Button
                variant="destructive"
                disabled={block !== null || resetting}
                onClick={() => void resetAll()}
              >
                Reset all
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </span>
  );
}

/**
 * A key that's a Nest's ID is that Nest's top folder; any other key is a folder's item ID, loaded
 * in batches (`useItemsByIds`). When a lookup fails, one row says so with Try again, rather than
 * showing every folder as Missing.
 */
function FolderLayoutRows({ entries }: { entries: [string, Layout][] }) {
  const nests = useNests();
  const nestName = (id: string) => nests.data?.nests.find((nest) => nest.id === id)?.displayName;
  const itemIds = nests.isSuccess
    ? entries.map(([id]) => id).filter((id) => nestName(id) === undefined)
    : [];
  const found = useItemsByIds(itemIds);
  const loading = nests.isPending || found.pending;

  if (nests.isError || found.error) {
    return (
      <TableRow>
        <TableCell colSpan={3} className="whitespace-normal">
          <LoadError
            subject="Folders"
            error={nests.error ?? found.error}
            onRetry={() => (nests.isError ? void nests.refetch() : found.retry())}
          />
        </TableCell>
      </TableRow>
    );
  }

  return entries.map(([id, layout]) => {
    const top = nestName(id);
    const item = found.items.get(id);
    let nest: string | undefined;
    let folder: ReactNode = (
      <span className="text-muted-foreground">
        {found.unreadable.has(id) ? "Path unavailable" : "Missing"}
      </span>
    );
    if (top !== undefined) {
      nest = top;
      folder = "Top folder";
    } else if (item) {
      nest = nestName(item.nestId);
      folder = <InlineCode>{item.summary.path}</InlineCode>;
    }
    return (
      <TableRow key={id}>
        <TableCell>
          {loading ? <Skeleton className="h-2.5 w-20" /> : (nest ?? <span aria-hidden>—</span>)}
        </TableCell>
        <TableCell>{loading ? <Skeleton className="h-2.5 w-32" /> : folder}</TableCell>
        <TableCell>{layoutLabel(layout)}</TableCell>
      </TableRow>
    );
  });
}
