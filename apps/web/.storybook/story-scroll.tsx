import { useRef, type ReactNode, type RefObject } from "react";

/**
 * A scrolling frame the size of the story, standing in for the workspace page that long lists draw
 * their rows in.
 */
export function StoryScroll({
  children,
}: {
  children(scrollRef: RefObject<HTMLDivElement | null>): ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef} className="bg-canvas h-dvh overflow-y-auto">
      {children(scrollRef)}
    </div>
  );
}
