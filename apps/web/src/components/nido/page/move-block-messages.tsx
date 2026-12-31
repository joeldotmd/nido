import { toast } from "@nido/ui";
import { movedTo, type Reason } from "./move-block-sentences";

/** Keep the message visible until dismissed. */
export const showNotMoved = ({ title, details }: Reason) =>
  toast.add({
    title,
    description: details.length > 0 && details.map((line) => <p key={line}>{line}</p>),
    timeout: 0,
  });

/** Show the request's error message as written. */
export const showFailed = (error: unknown) =>
  showNotMoved({ title: error instanceof Error ? error.message : String(error), details: [] });

/**
 * Show the destination with Open and, when available, Undo. Return a function that dismisses the
 * message.
 */
export function showMoved(
  place: string,
  onOpen: () => void,
  onUndo: (() => void) | null,
): () => void {
  const close = () => toast.close(id);
  const choice = (label: string, run: () => void) => ({
    label,
    onClick: () => {
      close();
      run();
    },
  });
  const choices = [choice("Open", onOpen)];
  if (onUndo !== null) choices.push(choice("Undo", onUndo));
  const id = toast.add({ title: movedTo(place), type: "choice", timeout: 0, data: { choices } });
  return close;
}
