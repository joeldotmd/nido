import { useId, type ReactNode } from "react";
import { useApiConnection } from "@/api/api-connection";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { SettingsBlockIdContext } from "./settings-block-context";
import { SettingsMessage } from "./SettingsMessage";
import { InlineCodeText } from "@/components/nido/InlineCodeText";

/**
 * Says once, above `children`, why nothing can be saved. Controls inside point their
 * `aria-describedby` to it through `useSettingsBlockId()`, so the reason is read once. Nothing is
 * said while connecting. While the page's `ConnectionNotice` says the server can't be reached, the
 * reason isn't shown here, only read: one notice at a time.
 */
export function SettingsBlockBanner({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const block = settingsSaveBlock(useSettings());
  // The settings stream and the page's connection can disagree for a moment, so the reason is left
  // unshown only while the page's ConnectionNotice shows it.
  const noticeShown = useApiConnection() === "unreachable";
  return (
    <SettingsBlockIdContext.Provider value={block?.reason ? id : undefined}>
      {block?.reason &&
        (block.brokenFile || !noticeShown ? (
          <div className={className}>
            <SettingsMessage id={id} block={block} />
          </div>
        ) : (
          // An open modal hides ConnectionNotice from screen readers, so repeat its alert here
          // without duplicating visible text.
          <p id={id} role="alert" className="sr-only">
            <InlineCodeText message={block.reason} />
          </p>
        ))}
      {children}
    </SettingsBlockIdContext.Provider>
  );
}
