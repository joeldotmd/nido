import type {
  ItemSummary,
  UploadChoice,
  UploadClash,
  UploadItem,
} from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/api/api-client";
import { isUploadIncomplete } from "@/api/api-guards";
import { findUploadClashes, isStaleAfterUpload, sendUpload } from "@/api/upload-queries";
import { readAgain } from "@/api/read-again";
import { freshPath, seenPath, withFreshPaths } from "@/api/readings";
import { useSettings } from "@/settings/settings-context";
import { folderText } from "../name-taken-text";
import { trackUpload } from "../move/change-line";
import { nextMark, recordUpload } from "../undo/undo-list";
import { showUndoable, type UndoableChange } from "../undo/undo-toast";
import { useMediaQuery } from "../use-media-query";
import { useWorkspace } from "../workspace-context";
import { carriesFiles, droppedUpload, takeDrop } from "./dropped-files";
import { onlyNamed, pickedUpload, topName, type PickedUpload } from "./picked-files";
import {
  UploadClashDialog,
  type ClashAnswer,
  type ClashChoice,
  type ClashQuestion,
} from "./UploadClashDialog";
import { canMerge, uploadedReplacing } from "./upload-sentences";
import { showIncomplete, showUploaded, showUploadError, showUploading } from "./upload-toasts";

/** Uploads into `folder`: a folder, a folder Page, a Project or the Nest's top. */
export type Uploads = {
  pickFiles(folder: ItemSummary): void;
  pickFolder(folder: ItemSummary): void;
  /** Call it from the `drop` event itself: the browser empties `transfer` once the event is over. */
  drop(folder: ItemSummary, transfer: DataTransfer): void;
};

export const UploadsContext = createContext<Uploads | null>(null);

/** Null where nothing can be uploaded, such as in the demo: Upload is left out. */
export const useUploads = () => useContext(UploadsContext);

type Asking = ClashQuestion & { answer(answer: ClashAnswer): void };

/** The API's choice for one taken name: Skip leaves the item out, which it calls `cancel`. */
const apiChoice = (choice: ClashChoice): UploadChoice => (choice === "skip" ? "cancel" : choice);

/**
 * On a touch screen, a file input that accepts any type offers the camera too. This type opens the
 * files straight away and keeps every file pickable. On desktop it would filter the files.
 */
const anyFileOnTouch = "application/octet-stream";

let nextToastId = 0;

/** Return the file name only when the upload contains exactly one file and no folders. */
function onlyFile(items: readonly UploadItem[]): string | null {
  const [only] = items;
  return items.length === 1 && only?.kind === "file" ? only.name : null;
}

/** The Nest-relative path of `name` in `folder`. */
const inFolder = (folder: ItemSummary, name: string) =>
  folder.path === "." ? name : `${folder.path}/${name}`;

/**
 * Before sending, an upload asks about each taken name in turn: Cancel stops the whole upload, and
 * Skip leaves out just that item. Under the Duplicate names setting's Keep both or Replace it
 * doesn't ask, and the API keeps both or sends the item with the name to the trash. One toast
 * follows each upload; when some items didn't land, it says why and offers Retry for those.
 * The toast offers Undo only when the upload succeeds, returns a change ID, and replaces at least
 * one item. The folder then reloads, and what landed shows selected in the Explorer.
 */
export function UploadProvider({ children }: { children: ReactNode }) {
  const { nest, revealInExplorer } = useWorkspace();
  const { snapshot } = useSettings();
  const duplicateNames = snapshot?.values["files.duplicateNames"];
  // Keep both and Replace need no answers: with none, the API follows the setting.
  const replaces = duplicateNames === "replace";
  const asks = duplicateNames !== "keep-both" && !replaces;
  const queryClient = useQueryClient();
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const target = useRef<ItemSummary | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const touch = useMediaQuery("(pointer: coarse)");
  // An upload asks its questions only once the one before has finished asking its own.
  const turn = useRef<Promise<void>>(Promise.resolve());

  const ask = useCallback(
    (question: ClashQuestion) =>
      new Promise<ClashAnswer>((resolve) =>
        setAsking({
          ...question,
          answer(answer) {
            setAsking(null);
            resolve(answer);
          },
        }),
      ),
    [],
  );

  /**
   * Asks about `clashes` in name order, into `choices`. A choice made for the others answers the
   * rest, except Merge for one it doesn't fit, which is asked. False when the answer is Cancel.
   */
  const askAll = useCallback(
    async (
      clashes: readonly UploadClash[],
      kinds: ReadonlyMap<string, UploadItem["kind"]>,
      choices: Record<string, UploadChoice>,
      folder: string,
    ) => {
      const previous = turn.current;
      let done: () => void = () => {};
      turn.current = new Promise((resolve) => (done = resolve));
      await previous;
      try {
        const sorted = [...clashes].sort((a, b) => (a.name < b.name ? -1 : 1));
        let forOthers: ClashChoice | null = null;
        for (const [index, clash] of sorted.entries()) {
          const kind = kinds.get(clash.name) ?? "file";
          if (forOthers && (forOthers !== "merge" || canMerge(clash, kind))) {
            choices[clash.name] = apiChoice(forOthers);
            continue;
          }
          const answer = await ask({
            clash,
            kind,
            folder,
            others: sorted.length - index - 1,
          });
          if (answer === "cancel") return false;
          choices[clash.name] = apiChoice(answer.choice);
          if (answer.forOthers) forOthers = answer.choice;
        }
        return true;
      } finally {
        done();
      }
    },
    [ask],
  );

  const run = useCallback(
    async (folder: ItemSummary, picked: PickedUpload) => {
      const folderName = folder.path === "." ? nest.displayName : folder.name;
      const kinds = new Map(picked.items.map((item) => [item.name, item.kind]));
      const id = `upload-${nextToastId++}`;
      // Send the folder’s reading with both the name conflict check and the upload. If the API
      // rejects the path, refresh the folder for the next attempt.
      const at = seenPath(folder);
      const send = <T,>(write: (now: typeof at) => Promise<T>) =>
        withFreshPaths(nest.id, [at], readAgain, ([now]) => write(now!));
      const reload = (paths: readonly string[]) =>
        queryClient.invalidateQueries({
          predicate: ({ queryKey }) =>
            isStaleAfterUpload(nest.id, freshPath(nest.id, at).path, paths, queryKey),
        });

      const choices: Record<string, UploadChoice> = {};
      const takenSeen: Record<string, string> = {};
      let clashes: readonly UploadClash[] = [];
      let reading: string | null = null;
      try {
        if (asks || replaces) {
          ({ clashes, reading } = await send((now) =>
            findUploadClashes(nest.id, now, picked.items),
          ));
        }
      } catch (error) {
        showUploadError(id, error, onlyFile(picked.items));
        return;
      }
      // With Replace selected, we still check for name conflicts so Undo waits only when a name is
      // taken. No prompt is needed.
      const replacesTaken = replaces && clashes.length > 0;
      if (replaces) clashes = [];
      for (;;) {
        // Cancel stops the whole upload, before anything is sent.
        if (!(await askAll(clashes, kinds, choices, folderText(folder.path, nest.displayName))))
          return;
        for (const { name } of clashes) {
          if (reading === null) delete takenSeen[name];
          else takenSeen[name] = reading;
        }
        const sent = picked.items.map((item) => item.name).filter((n) => choices[n] !== "cancel");
        if (sent.length === 0) return;
        const entries = picked.entries.filter((entry) => choices[topName(entry.path)] !== "cancel");
        showUploading(id, sent, folderName);
        const startedAt = nextMark();
        try {
          const upload = async () => {
            const result = await send((now) =>
              sendUpload(nest.id, now, choices, takenSeen, entries),
            );
            const landed = result.items.filter((item) => item.outcome !== "cancelled");
            const { changeId, replaced } = result;
            const [firstReplaced] = replaced;
            if (changeId === null || firstReplaced === undefined) return { landed, change: null };
            const several = replaced.length > 1;
            const change: UndoableChange = {
              nestId: nest.id,
              changeId,
              toastId: id,
              ...uploadedReplacing(landed, replaced, folderName),
              original: {
                kind: "upload",
                path: several ? freshPath(nest.id, at).path : firstReplaced,
                several,
                nestName: nest.displayName,
              },
            };
            recordUpload(change, startedAt);
            return { landed, change };
          };
          // Keyboard Undo waits for Replace and Merge because both can replace existing items. Other
          // uploads don’t add an undo step, so the shortcut can undo the previous change right away.
          const canReplace =
            replacesTaken ||
            Object.values(choices).some((choice) => choice === "replace" || choice === "merge");
          const uploading = upload();
          if (canReplace) {
            const recorded = uploading.then(
              ({ change }) => change !== null,
              () => false,
            );
            trackUpload(nest.id, startedAt, recorded);
          }
          const { landed, change } = await uploading;
          if (change) showUndoable(queryClient, change);
          else {
            showUploaded(
              id,
              landed.map((item) => item.name),
              folderName,
            );
          }
          await reload(landed.map((item) => item.path));
          revealInExplorer(landed.map((item) => item.path));
          return;
        } catch (error) {
          // A name taken since it was checked: ask about it too, then send again.
          // Ask again even for a name the user already answered if a different item has it now.
          if (
            error instanceof ApiError &&
            error.code === "upload-clash" &&
            error.details?.clashes
          ) {
            clashes = error.details.clashes;
            reading = error.reading;
            continue;
          }
          const upload = error instanceof ApiError ? error.details?.upload : undefined;
          if (!isUploadIncomplete(upload)) {
            showUploadError(
              id,
              error,
              onlyFile(picked.items.filter((item) => sent.includes(item.name))),
            );
            return;
          }
          const landed = upload.items.filter((item) => item.outcome !== "cancelled");
          const landedNames = new Set(landed.map((item) => item.name));
          const missing = new Set(sent.filter((name) => !landedNames.has(name)));
          showIncomplete(
            id,
            {
              sent,
              landed: landed.map((item) => item.name),
              failed: upload.failed,
              kinds,
              nestName: nest.displayName,
            },
            () => void run(folder, onlyNamed(picked, missing)),
          );
          await reload([
            ...landed.map((item) => item.path),
            ...upload.failed.flatMap((item) => (item.partial ? [inFolder(folder, item.name)] : [])),
          ]);
          revealInExplorer(landed.map((item) => item.path));
          return;
        }
      }
    },
    [askAll, asks, replaces, nest.displayName, nest.id, queryClient, revealInExplorer],
  );

  const uploads = useMemo<Uploads>(
    () => ({
      pickFiles(folder) {
        target.current = folder;
        filesInput.current?.click();
      },
      pickFolder(folder) {
        target.current = folder;
        folderInput.current?.click();
      },
      drop(folder, transfer) {
        const taken = takeDrop(transfer);
        if (taken.length === 0) return;
        void droppedUpload(taken).then(
          (dropped) => {
            if (dropped.items.length > 0) void run(folder, dropped);
          },
          (error: unknown) => showUploadError(`upload-${nextToastId++}`, error),
        );
      },
    }),
    [run],
  );

  // Files dropped where they can't upload would have the browser open them in place of the app.
  // Drop targets take the drag first; anywhere else the pointer says no and a drop does nothing.
  useEffect(() => {
    const refuse = (event: DragEvent) => {
      if (event.defaultPrevented || !carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);

  const picked = (input: HTMLInputElement) => {
    const folder = target.current;
    const files = input.files ? [...input.files] : [];
    // Cleared, so picking the same files again uploads them again.
    input.value = "";
    if (folder && files.length > 0) void run(folder, pickedUpload(files));
  };

  return (
    <UploadsContext value={uploads}>
      {children}
      <input
        ref={filesInput}
        type="file"
        multiple
        accept={touch ? anyFileOnTouch : undefined}
        hidden
        data-testid="upload-files-input"
        onChange={(event) => picked(event.currentTarget)}
      />
      <input
        // React has no prop for it.
        ref={(input) => {
          folderInput.current = input;
          input?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        hidden
        data-testid="upload-folder-input"
        onChange={(event) => picked(event.currentTarget)}
      />
      <UploadClashDialog question={asking} onAnswer={(choice) => asking?.answer(choice)} />
    </UploadsContext>
  );
}
