import { nestSegment } from "@nido/core/addresses";
import { Navigate } from "@tanstack/react-router";
import { useNests } from "@/api/content-queries";
import { LoadError } from "@/components/nido/LoadError";
import { readLastNest } from "./last-nest";

/** `/` and `/n/`: the Nest this browser opened last, or the first one, at its top. */
export function HomeRoute() {
  const nests = useNests();
  if (nests.isPending) return null;
  if (nests.isError) {
    return (
      <main className="bg-canvas min-h-app grid place-items-center px-6">
        <LoadError
          subject="list of Nests"
          error={nests.error}
          onRetry={() => void nests.refetch()}
        />
      </main>
    );
  }
  const lastNest = readLastNest();
  const nest = nests.data.nests.find(({ id }) => id === lastNest) ?? nests.data.nests[0];
  if (!nest) {
    return (
      <main className="bg-canvas text-foreground min-h-app grid place-items-center px-6">
        <p className="text-ui-base text-muted-foreground">This Home has no Nests yet.</p>
      </main>
    );
  }
  return (
    <Navigate to="/n/$nest" params={{ nest: nestSegment(nest.displayName, nest.id) }} replace />
  );
}
