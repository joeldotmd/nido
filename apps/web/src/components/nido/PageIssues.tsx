import { Alert, AlertDescription } from "@nido/ui";
import { InlineCodeText } from "./InlineCodeText";

/** What in a page's frontmatter can't be read, such as an ID that isn't valid, above what shows. */
export function PageIssues({ messages }: { messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <Alert role="status" variant="warning" className="mb-[var(--content-block-gap)]">
      <AlertDescription>
        {messages.map((message, index) => (
          // Two can read the same, so the place in the list tells them apart.
          <p key={index}>
            <InlineCodeText message={message} />
          </p>
        ))}
      </AlertDescription>
    </Alert>
  );
}
