import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { useSavePageTitle } from "@/api/title-queries";
import { InlineCodeText } from "./InlineCodeText";
import { takeTitleWhenShown } from "./new-page-title";
import { besideLine } from "./move/change-line";
import { retitled } from "./move/move-sentences";
import { failedSaveToast } from "./page/page-save-alerts";
import { pageSaveQueues } from "./page/use-page-saving";
import { readAgain } from "@/api/read-again";
import { queueTitleSave, seenPath, titleKey, withFreshPaths } from "@/api/readings";
import { recordChange } from "./undo/undo-list";
import { isRefused, titleError, titleNotSaved, TOAST_OFFLINE } from "./title-sentences";
import { useWorkspace } from "./workspace-context";

/**
 * Select the title when a new page opens. Enter saves and moves to the body when it's ready.
 * Clicking away saves too. Escape or a blank entry restores the saved title. Keep a rejected edit
 * visible and use `title-sentences.ts` to explain the error below it. Queue title changes between
 * text saves because both write the same file.
 */
export function PageTitleField({ item }: { item: ItemSummary & { title: string } }) {
  const { nest } = useWorkspace();
  const save = useSavePageTitle(nest.id);
  const [value, setValue] = useState(item.title);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();
  // Enter can trigger blur. Track the pending request so blur skips a duplicate and an earlier
  // response can't clear a later save of the same title.
  const pending = useRef<{ title: string; send: number } | null>(null);
  const sends = useRef(0);
  // Remember a successful save immediately because the page data can still show the old title.
  const saved = useRef(item.title);
  // After a rejection, only Enter retries the same title. Editing clears the rejection.
  const refused = useRef<string | null>(null);
  /** Compare edits with the latest pending title, or the saved title if nothing is pending. */
  const expected = () => pending.current?.title ?? saved.current;
  const key = titleKey(nest.id, item.id, item.path);
  // Show save errors below the field while it's mounted and in a toast after it unmounts.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Keep the current edit visible while a save is pending or the field has unsaved changes.
  const shown = useRef(item.title);
  useEffect(() => {
    const before = shown.current;
    shown.current = item.title;
    if (pending.current !== null) return;
    saved.current = item.title;
    setValue((typed) => (typed === before ? item.title : typed));
  }, [item.title]);

  // Resize the field when the title wraps.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    const element = field.current;
    if (element && takeTitleWhenShown(nest.id, item.path)) {
      element.focus();
      element.select();
    }
  }, [nest.id, item.path]);

  /**
   * Record the saved title for keyboard Undo. Showing a toast after every title edit would
   * interrupt writing.
   */
  const record = (changeId: string, from: string, to: string) =>
    recordChange({
      nestId: nest.id,
      changeId,
      toastId: `title-${changeId}`,
      text: retitled(from, to),
      undoneText: retitled(to, from),
      original: { kind: "title", from, to, nestName: nest.displayName },
      onDone: (label) => {
        if (!mounted.current || pending.current !== null) return;
        // A quick Undo can restore the old title before the page data ever shows the new one.
        // Update the field directly without overwriting newer edits.
        const before = saved.current;
        const now = label === "Undo" ? from : to;
        saved.current = now;
        shown.current = now;
        setValue((typed) => (typed === before ? now : typed));
      },
    });

  /** Set `again` on Enter to retry a rejected title. Leaving the field skips that retry. */
  const send = (typed: string, again = false) => {
    const title = typed.trim();
    if (title === "") {
      setValue(expected());
      setError(null);
      return;
    }
    if (title === expected()) {
      if (title !== typed) setValue(title);
      return;
    }
    if (!again && title === refused.current) return;
    // Remember the previous title so the toast can identify the page if this save fails.
    const name = expected();
    const sent = { title, send: (sends.current += 1) };
    pending.current = sent;
    refused.current = null;
    // Trim the displayed title too. Otherwise the extra spaces look like an unsaved edit and block
    // later updates.
    if (title !== typed) setValue(title);
    setError(null);
    // Keep the page’s path and reading together while the save waits. If the API rejects the path,
    // refresh the page for the next attempt, using its ID when available.
    const { id } = item;
    const at = seenPath(item);
    const saving = queueTitleSave(key, () =>
      withFreshPaths(nest.id, [at], readAgain, ([now]) => {
        const write = () => save.mutateAsync({ path: now!.path, seen: now!.seen, title });
        const queue =
          id === null ? null : pageSaveQueues.get({ nestId: nest.id, id, path: now!.path });
        return queue ? queue.between(write) : write();
      }),
    ).then(
      ({ changeId }) => {
        if (title !== saved.current) record(changeId, saved.current, title);
        saved.current = title;
        shown.current = title;
        if (pending.current === sent) pending.current = null;
      },
      (failure: unknown) => {
        // Ignore a failure from an older request once the user has submitted a newer title.
        if (pending.current !== sent) return;
        pending.current = null;
        // Require Enter to retry a rejected title. After a connection failure or server error,
        // leaving the field can retry it too.
        if (isRefused(failure)) {
          refused.current = title;
        }
        if (!mounted.current) {
          // The field is gone, so show the page name and the reason in a toast.
          toast.add(
            failedSaveToast({
              id: `title-not-saved-${key}`,
              title: titleNotSaved(name),
              line: <InlineCodeText message={titleError(failure, "closed") ?? TOAST_OFFLINE} />,
            }),
          );
          return;
        }
        // Cancel the pending focus change. Moving focus to the editor would submit the rejected
        // title again on blur.
        stopWaiting.current?.();
        setError(titleError(failure));
      },
    );
    void besideLine(nest.id, saving);
  };

  // A keyboard shortcut can close or switch tabs without firing blur. Submit the latest edit on
  // unmount.
  const latest = useRef({ value, send });
  useLayoutEffect(() => {
    latest.current = { value, send };
  });
  useEffect(() => () => latest.current.send(latest.current.value), []);

  // Cancel the pending focus change if the user edits the title again or the field unmounts.
  const stopWaiting = useRef<(() => void) | null>(null);
  useEffect(() => () => stopWaiting.current?.(), []);

  /** Move the cursor to the start of the page body. */
  const toText = () => {
    const article = field.current?.closest("article");
    const text = () => article?.querySelector<HTMLElement>('[contenteditable="true"]');
    stopWaiting.current?.();
    if (!article || text()) return text()?.focus();
    // Enter can arrive before the editor loads. When the editor appears, focus it only if the title
    // still has focus.
    const watch = new MutationObserver(() => {
      const found = text();
      if (!found) return;
      stopWaiting.current?.();
      if (document.activeElement === field.current) found.focus();
    });
    stopWaiting.current = () => {
      watch.disconnect();
      stopWaiting.current = null;
    };
    watch.observe(article, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["contenteditable"],
    });
  };

  return (
    <h1 className="nido-page-title relative">
      <textarea
        ref={field}
        aria-label="Title"
        rows={1}
        value={value}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        autoComplete="off"
        className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 [letter-spacing:inherit] text-inherit outline-none [font:inherit]"
        onChange={(event) => {
          // Replace pasted line breaks with spaces so the title stays on one line.
          setValue(event.target.value.replace(/\r\n|[\r\n]/gu, " "));
          setError(null);
          refused.current = null;
          stopWaiting.current?.();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send(value, true);
            toText();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setValue(expected());
            setError(null);
          }
        }}
        // Save when focus moves elsewhere on the page. Switching windows leaves the edit open.
        onBlur={() => {
          if (document.hasFocus()) send(value);
        }}
      />
      {error === null ? null : (
        <div
          id={errorId}
          role="alert"
          className="bg-popover text-destructive-text border-destructive text-navigation rounded-notice absolute inset-x-0 top-full z-20 mt-1 flex flex-col gap-1 border px-2 py-1.5 font-sans font-normal tracking-normal shadow-(--field-problem-shadow)"
        >
          <p>
            <InlineCodeText message={error} />
          </p>
        </div>
      )}
    </h1>
  );
}
