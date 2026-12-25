import type { ReactNode } from "react";
import { InlineCode } from "./code/InlineCode";

/**
 * Shows a message from Nido with the commands or paths it names in backticks as inline code,
 * without the backticks, so screen readers read plain text.
 */
export function InlineCodeText({ message }: { message: string }): ReactNode {
  // Splitting on the backticks puts every quoted part at an odd index.
  return message
    .split("`")
    .map((part, index) => (index % 2 === 1 ? <InlineCode key={index}>{part}</InlineCode> : part));
}
