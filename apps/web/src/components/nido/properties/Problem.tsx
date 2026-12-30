import { UiIcon } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";

/** What's wrong with a property's value or name, beside it or on a line under it. */
export function Problem({ id, message }: { id?: string; message: string }) {
  return (
    <span
      id={id}
      role={id === undefined ? undefined : "alert"}
      className="bg-status-warning text-status-warning-foreground text-ui-xs rounded-chip inline-flex max-w-full items-center gap-1 py-px pr-2.5 pl-1.5 leading-5"
    >
      <UiIcon icon="ui.status.error" size={14} />
      <span>
        <InlineCodeText message={message} />
      </span>
    </span>
  );
}
