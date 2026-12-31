import type { ReactNode } from "react";
import { InlineCodeText } from "./InlineCodeText";

/**
 * Preserves line breaks and displays text in backticks as inline code. The last line stays inline so
 * a toast’s button can go beside it.
 */
export function MessageLines({ message }: { message: string }): ReactNode {
  const lines = message.split("\n");
  if (lines.length === 1) return <InlineCodeText message={message} />;
  return lines.map((line, index) => (
    <span key={line} className={index < lines.length - 1 ? "block" : undefined}>
      <InlineCodeText message={line} />
    </span>
  ));
}
