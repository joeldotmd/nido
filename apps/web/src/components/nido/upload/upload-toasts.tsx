import { Fragment } from "react";
import type { UploadFailedItem } from "@nido/core/content-contract";
import { toast } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { failureMessages, incomplete, uploaded, uploading } from "./upload-sentences";

// An upload's one toast, updated in place under its `id`: sending, then what landed or why not.

/** "Uploading 5 items to `Docs`…", until it's done. */
export function showUploading(id: string, names: readonly string[], folderName: string) {
  toast.add({
    id,
    title: uploading(names, folderName),
    description: undefined,
    actionProps: undefined,
    timeout: 0,
  });
}

/** "Uploaded 5 items to `Docs`", for the usual time. */
export function showUploaded(id: string, names: readonly string[], folderName: string) {
  toast.add({
    id,
    title: uploaded(names, folderName),
    description: undefined,
    actionProps: undefined,
    timeout: undefined,
  });
}

/**
 * What landed and what didn't, with why, and Retry for those that didn't. Core's own sentences
 * follow, their paths as code. It stays until it's acted on or closed.
 */
export function showIncomplete(
  id: string,
  { sent, landed, failed }: { sent: string[]; landed: string[]; failed: UploadFailedItem[] },
  onRetry: () => void,
) {
  toast.add({
    id,
    title: (
      <>
        {incomplete(sent, landed, failed)}
        {failureMessages(failed).map((message) => (
          <Fragment key={message}>
            {" "}
            <InlineCodeText message={message} />
          </Fragment>
        ))}
      </>
    ),
    description: undefined,
    actionProps: {
      children: "Retry",
      onClick: () => {
        toast.close(id);
        onRetry();
      },
    },
    timeout: 0,
  });
}

/** An upload that couldn't start or was refused: Core's reason, its paths as code, until closed. */
export function showUploadError(id: string, error: unknown) {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");
  toast.add({
    id,
    title: <InlineCodeText message={`Unable to upload: ${reason}.`} />,
    description: undefined,
    actionProps: undefined,
    timeout: 0,
  });
}
