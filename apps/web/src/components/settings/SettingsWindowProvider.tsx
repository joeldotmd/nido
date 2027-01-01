import { useCallback, useEffect, useState, type ReactNode } from "react";
import { OpenSettingsWindowContext, type SettingsPlace } from "./settings-window-context";
import { SettingsWindow } from "./SettingsWindow";

/** `Ctrl+,` or `Cmd+,`. Both work on every OS. */
function isSettingsShortcut(event: KeyboardEvent): boolean {
  return event.key === "," && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/** Owns whether the Settings window is open, opens it with the shortcut, and renders it. */
export function SettingsWindowProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<SettingsPlace | undefined>();
  const openWindow = useCallback((at?: SettingsPlace) => {
    setPlace(at);
    setOpen(true);
  }, []);
  const closeWindow = useCallback(() => setOpen(false), []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!isSettingsShortcut(event)) return;
      event.preventDefault();
      openWindow();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openWindow]);

  return (
    <OpenSettingsWindowContext.Provider value={openWindow}>
      {children}
      {open && <SettingsWindow place={place} onClose={closeWindow} />}
    </OpenSettingsWindowContext.Provider>
  );
}
