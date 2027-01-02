import { Button } from "@nido/ui";
import { useId } from "react";
import { copyAnnouncement, useCopyText } from "../use-copy-text";

function Message({ text }: { text: string }) {
  const { result, copy } = useCopyText();
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="min-w-0">“{text}”</span>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Copy “${text}”`}
        onClick={() => copy("message", text)}
      >
        {result === null ? "Copy" : result.copied ? "Copied" : "Copy failed"}
      </Button>
      <span role="status" className="sr-only">
        {copyAnnouncement(result)}
      </span>
    </li>
  );
}

export function MessagesToTry({ messages }: { messages: readonly string[] }) {
  const labelId = useId();
  return (
    <div className="text-ui-sm text-foreground w-full text-left">
      <p id={labelId} className="font-semibold">
        Messages to try
      </p>
      <ul aria-labelledby={labelId} className="mt-2 space-y-3">
        {messages.map((text) => (
          <Message key={text} text={text} />
        ))}
      </ul>
    </div>
  );
}
