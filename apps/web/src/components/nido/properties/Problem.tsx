import { UiIcon } from "@nido/ui";
import { MessageLines } from "../MessageLines";

/**
 * What's wrong with a property's value or name, beside it or under it: the reason, then a line for
 * each detail.
 */
export function Problem({ id, message }: { id?: string; message: string }) {
  return (
    <span
      id={id}
      data-problem=""
      role={id === undefined ? undefined : "alert"}
      className="bg-status-warning text-status-warning-foreground text-ui-xs rounded-notice inline-flex max-w-full items-start gap-1.5 px-2.5 py-1 leading-5"
    >
      <UiIcon icon="ui.status.error" size={14} className="mt-0.75" />
      {/* A value beside it lines up with this text, not the icon. */}
      <span className="self-baseline">
        <MessageLines message={message} />
      </span>
    </span>
  );
}
