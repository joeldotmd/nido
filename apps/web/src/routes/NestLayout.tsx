import { nestSegment, parseTitleAndId } from "@nido/core/addresses";
import { getRouteApi, Outlet, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { ApiError } from "@/api/api-client";
import { useNest } from "@/api/content-queries";
import { LoadError } from "@/components/nido/LoadError";
import { useInPanel } from "@/components/nido/in-panel";
import { WorkspaceShell } from "@/components/nido/WorkspaceShell";
import { rememberLastNest } from "./last-nest";
import { NotFoundView } from "./NotFoundView";

const nestRoute = getRouteApi("/n/$nest");

/**
 * A panel's page (`PanelPage`) already has the Nest's shell around it, so only the page draws
 * there.
 */
export function NestLayout() {
  const inPanel = useInPanel();
  const { nest: segment } = nestRoute.useParams();
  if (inPanel) return <Outlet />;
  const parsed = parseTitleAndId(segment);
  if (!parsed) return <NotFoundView fullPage />;
  return <NestWorkspace nestId={parsed.id} segment={segment} />;
}

function NestWorkspace({ nestId, segment }: { nestId: string; segment: string }) {
  const nest = useNest(nestId);
  const router = useRouter();
  const { href } = useLocation();
  const canonical = nest.data && nestSegment(nest.data.displayName, nest.data.id);

  useEffect(() => {
    if (!canonical) return;
    rememberLastNest(nestId);
    // The Nest's name in the address is decorative; an old or mistyped one is corrected in place.
    if (canonical !== segment) {
      void router.navigate({
        href: href.replace(`/n/${segment}`, `/n/${canonical}`),
        replace: true,
      });
    }
  }, [canonical, href, nestId, router, segment]);

  if (nest.isPending) return null;
  if (nest.isError) {
    if (nest.error instanceof ApiError && nest.error.code === "nest-not-found") {
      return <NotFoundView fullPage>This Home has no Nest with this address.</NotFoundView>;
    }
    return (
      <main className="bg-canvas min-h-app grid place-items-center px-6">
        <LoadError subject="Nest" error={nest.error} onRetry={() => void nest.refetch()} />
      </main>
    );
  }
  return (
    // A Nest's tabs and open folders are its own, so another Nest starts a new shell.
    <WorkspaceShell key={nestId} nest={nest.data} nestParam={canonical ?? segment}>
      <Outlet />
    </WorkspaceShell>
  );
}
