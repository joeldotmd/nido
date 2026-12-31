import { Fragment } from "react";
import type { UploadFailedItem } from "@nido/core/content-contract";
import { toast } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { MessageLines } from "../MessageLines";
import {
  failureMessages,
  incomplete,
  uploaded,
  uploadError,
  uploading,
  type UploadKinds,
} from "./upload-sentences";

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
 * What landed and what didn't, with why, and Retry missing items for those that didn't. Core's own sentences
 * follow, their paths as code. It stays until it's acted on or closed.
 */
export function showIncomplete(
  id: string,
  {
    sent,
    landed,
    failed,
    kinds,
    nestName,
  }: {
    sent: string[];
    landed: string[];
    failed: UploadFailedItem[];
    kinds: UploadKinds;
    nestName: string;
  },
  onRetry: () => void,
) {
  toast.add({
    id,
    title: (
      <>
        {incomplete(sent, landed, failed, kinds)}
        {failureMessages(failed, nestName).map((message, index, all) => (
          <Fragment key={message}>
            {/* Insert a line break after a multiline error because `MessageLines` leaves its last
                line inline. */}
            {all[index - 1]?.includes("\n") ? <br /> : " "}
            <MessageLines message={message} />
          </Fragment>
        ))}
      </>
    ),
    description: undefined,
    actionProps: {
      children: "Retry missing items",
      onClick: () => {
        toast.close(id);
        onRetry();
      },
    },
    timeout: 0,
  });
}

/**
 * Show the upload error until dismissed and format paths in backticks as inline code.
 * Pass `file` for a single file so the size error can name it.
 */
export function showUploadError(id: string, error: unknown, file: string | null = null) {
  toast.add({
    id,
    title: <InlineCodeText message={uploadError(error, file)} />,
    description: undefined,
    actionProps: undefined,
    timeout: 0,
  });
}
