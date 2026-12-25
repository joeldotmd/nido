import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type SettingsRowProps = {
  title: ReactNode;
  /** A short line under the title, smaller and muted. */
  description?: ReactNode;
  /** Under the description, at the Small meta level, such as a note and its button. */
  note?: ReactNode;
  /** Ids for the title and description, so the control can be named and described by them. */
  titleId?: string;
  descriptionId?: string;
  /** Drawn before the title, such as an icon role's current icon. */
  media?: ReactNode;
  /** The control, or the row's buttons. */
  children: ReactNode;
  /** Shown under the whole row, such as a failed save. */
  footer?: ReactNode;
  className?: string;
};

/** On a narrow row the control wraps below the text, and it's never wider than the row. */
export function SettingsRow({
  title,
  description,
  note,
  titleId,
  descriptionId,
  media,
  children,
  footer,
  className,
}: SettingsRowProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-(--settings-row-gap-x) gap-y-(--settings-row-gap-y) py-(--settings-row-padding-y)",
        className,
      )}
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-(--settings-row-media-gap)">
        {media}
        <div className="min-w-0">
          <p id={titleId} className="nido-settings-row-title">
            {title}
          </p>
          {description && (
            <p id={descriptionId} className="nido-settings-description">
              {description}
            </p>
          )}
          {note}
        </div>
      </div>
      <div className="ml-auto flex max-w-full min-w-0 shrink-0 flex-wrap items-center justify-end gap-(--settings-row-controls-gap)">
        {children}
      </div>
      {footer && <div className="basis-full">{footer}</div>}
    </div>
  );
}
