import type { ChatsHost } from "@nido/chats/client";
import { ChatsLimits } from "@nido/chats/contract";
import { AttachButton, BoxFiles } from "@nido/chats/screens";
import { toast } from "@nido/ui";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
} from "react";
import { carriesFiles } from "../nido/upload/dropped-files";
import type { useDraft } from "./use-draft";

const most = ChatsLimits.messageFiles;
const showFileLimit = () =>
  toast.add({
    id: "chat-file-limit",
    title: `You can only send up to ${most} files in one message.`,
  });

/**
 * Attaches files from the plus button, the clipboard, or a drop anywhere on the chat.
 * Pass `box` to `MessageBox` and `handlers` to the surrounding page. Use `canSend` to
 * disable Send during uploads. Leave Send enabled for drafts over the file limit so
 * `sendWithinLimit` can show the toast again on each attempt without sending the message.
 * `MessageBox` checks for an empty message because the draft may not include the dictated
 * words yet.
 */
export function useBoxFiles(
  host: ChatsHost,
  draft: ReturnType<typeof useDraft>,
  boxRef: RefObject<HTMLTextAreaElement | null>,
) {
  const { files } = draft;
  const [over, setOver] = useState(false);
  // Count drag entries and exits across the page and its children. At zero, the drag has left the page.
  const depth = useRef(0);
  const focusBox = () => {
    // On a phone, focus would open the keyboard over the chat.
    if (window.matchMedia("(pointer: fine)").matches) boxRef.current?.focus();
  };
  const attach = (picked: File[]) => {
    if (!draft.attach(host, picked)) showFileLimit();
    focusBox();
  };

  const good = files.filter(({ failure }) => failure === null);
  // Undo send can exceed the file limit. Keep every file so the user can choose which to remove.
  const tooMany = good.length > most;
  const canSend = good.every(({ upload }) => upload !== null);
  useEffect(() => {
    if (tooMany) showFileLimit();
  }, [tooMany]);

  const sendWithinLimit = async (send: () => Promise<unknown>) => {
    if (tooMany) showFileLimit();
    else await send();
  };

  const leave = () => {
    depth.current = 0;
    setOver(false);
  };
  return {
    canSend,
    sendWithinLimit,
    box: {
      hasFiles: files.length > 0,
      canSendWithoutText: good.length > 0,
      dropTarget: over,
      leading: <AttachButton onFiles={attach} />,
      above:
        files.length > 0 ? (
          <BoxFiles
            files={files}
            mostBytes={ChatsLimits.attachmentBytes}
            onRemove={(key) => {
              draft.removeFile(host, key);
              if (files.length === 1) focusBox();
            }}
          />
        ) : null,
    },
    handlers: {
      onPaste(event: ClipboardEvent) {
        const { types, files: pasted } = event.clipboardData;
        // Copied table cells can include an image. Let the browser paste the text instead.
        if (pasted.length === 0 || (types.includes("text/plain") && types.includes("text/html"))) {
          return;
        }
        event.preventDefault();
        attach([...pasted]);
      },
      onDragEnter(event: DragEvent) {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      },
      onDragOver(event: DragEvent) {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave(event: DragEvent) {
        if (!carriesFiles(event.dataTransfer)) return;
        depth.current -= 1;
        if (depth.current <= 0) leave();
      },
      onDrop(event: DragEvent) {
        leave();
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        attach([...event.dataTransfer.files]);
      },
    },
  };
}
