import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { SettingsContext } from "./settings-context";
import { createSettingsStream } from "./settings-stream";

/** Opens one settings stream for the page and shares its state. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [stream] = useState(createSettingsStream);
  useEffect(() => {
    stream.connect();
    return () => stream.close();
  }, [stream]);
  const state = useSyncExternalStore(stream.subscribe, stream.getState);
  return <SettingsContext.Provider value={state}>{children}</SettingsContext.Provider>;
}
