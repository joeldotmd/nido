import type { ReactNode } from "react";
import { InlineCodeText } from "./InlineCodeText";

/** Text in backticks, such as a path, which may hold a date and can break anywhere. */
const CODE = /(`[^`]*`)/u;
/** A date such as `2027-01-15`, with its time or the end of its range. */
const DATE = /(\d{4}-\d{2}-\d{2}(?:[T/][\d:/T-]*\d)?)/u;

/** A line whose dates don't break at their hyphens. */
function Line({ text }: { text: string }): ReactNode {
  // Splitting on a captured pattern puts every match at an odd index.
  return text.split(CODE).map((part, index) =>
    index % 2 === 1 ? (
      <InlineCodeText key={index} message={part} />
    ) : (
      part.split(DATE).map((piece, at) =>
        at % 2 === 1 ? (
          <span key={`${index} ${at}`} className="whitespace-nowrap">
            {piece}
          </span>
        ) : (
          piece
        ),
      )
    ),
  );
}

/**
 * Preserves line breaks, keeps dates whole, and displays text in backticks as inline code. The last
 * line stays inline so a toast’s button can go beside it.
 */
export function MessageLines({ message }: { message: string }): ReactNode {
  const lines = message.split("\n");
  if (lines.length === 1) return <Line text={message} />;
  return lines.map((line, index) => (
    <span key={line} className={index < lines.length - 1 ? "block" : undefined}>
      <Line text={line} />
    </span>
  ));
}
