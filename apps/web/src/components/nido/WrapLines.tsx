import type { ComponentType, ReactNode } from "react";
import { useAppWindow } from "./app-window";
import { ariaShortcut, useShortcutHint } from "./keyboard-shortcuts";
import { isMacPlatform } from "./use-show-hidden";
import { useWrapLines } from "./use-wrap-lines";

/** Show the shortcut and check Wrap lines when Source wraps long lines. */
export function WrapLinesItem({
  CheckboxItem,
  Shortcut,
}: {
  CheckboxItem: ComponentType<{
    checked: boolean;
    disabled: boolean;
    "aria-keyshortcuts": string;
    onCheckedChange(): void;
    children: ReactNode;
  }>;
  Shortcut: ComponentType<{ "aria-hidden": true; className: string; children: ReactNode }>;
}) {
  const { wrap, toggle } = useWrapLines();
  const appWindow = useAppWindow();
  return (
    <CheckboxItem
      checked={wrap}
      disabled={toggle === null}
      aria-keyshortcuts={ariaShortcut("source.wrapLines", isMacPlatform(), appWindow)}
      onCheckedChange={() => toggle?.()}
    >
      <span>Wrap lines</span>
      <Shortcut aria-hidden className="pl-4 max-sm:hidden">
        {useShortcutHint("source.wrapLines")}
      </Shortcut>
    </CheckboxItem>
  );
}
