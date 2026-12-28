import { Skeleton } from "@nido/ui";
import { bubbleShape } from "./Timeline";

/**
 * Keep placeholders above the chat while older rows remain. Only screen readers announce
 * the load, and only while a request is in progress.
 */
export function OlderRows({ loading }: { loading: boolean }) {
  return (
    <>
      <p role="status" className="sr-only">
        {loading ? "Loading earlier messages" : ""}
      </p>
      <Skeleton className={`${bubbleShape} h-11 w-[60%]`} />
      <div className="flex flex-col gap-2">
        {["w-[92%]", "w-full", "w-[64%]"].map((width) => (
          <Skeleton key={width} className={`h-4 ${width}`} />
        ))}
      </div>
    </>
  );
}
