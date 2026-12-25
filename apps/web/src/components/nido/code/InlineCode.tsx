import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Code within a line of text, such as a command in a message. Pages style theirs the same way. */
export function InlineCode({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn("nido-inline-code", className)}>{children}</code>;
}
