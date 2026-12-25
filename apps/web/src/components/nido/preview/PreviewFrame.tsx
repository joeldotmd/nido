import { createContext, useContext, useState, type ReactNode } from "react";
import { useSettings } from "@/settings/settings-context";

/** The frame's region, for viewers that answer keys while it has focus. */
const PreviewFrameContext = createContext<HTMLElement | null>(null);

/** The frame's region element around this viewer, once it's in the page. */
export function usePreviewFrame(): HTMLElement | null {
  return useContext(PreviewFrameContext);
}

/**
 * Preview's viewer area: one region, named after the file, that keyboard users can focus. Its
 * viewers zoom, pan and seek with sideways drags, so a swipe in it never opens a panel.
 */
export function PreviewFrame({ name, children }: { name: string; children: ReactNode }) {
  const { snapshot } = useSettings();
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  return (
    <div
      ref={setFrame}
      role="region"
      aria-label={name}
      tabIndex={0}
      data-sideways-drags
      data-background={snapshot?.values["preview.background"] ?? "page"}
      data-edge={snapshot?.values["preview.edge"] ?? "shadow"}
      className="nido-preview-area absolute inset-0 overflow-hidden"
    >
      <PreviewFrameContext value={frame}>{children}</PreviewFrameContext>
    </div>
  );
}
