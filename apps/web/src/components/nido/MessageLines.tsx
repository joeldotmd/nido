import type { ReactNode } from "react";
import { InlineCodeText } from "./InlineCodeText";

/** Preserves line breaks and displays text in backticks as inline code. */
export function MessageLines({ message }: { message: string }): ReactNode {
  const lines = message.split("\n");
  if (lines.length === 1) return <InlineCodeText message={message} />;
  return lines.map((line) => (
    <span key={line} className="block">
      <InlineCodeText message={line} />
    </span>
  ));
}
