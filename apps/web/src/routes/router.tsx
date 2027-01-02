import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  parseSearchWith,
  redirect,
  stringifySearchWith,
  type RouterHistory,
} from "@tanstack/react-router";
import { AllowAppPage } from "@/components/nido/allow-app/AllowAppPage";
import { useInPanel } from "@/components/nido/in-panel";
import { MoveRuns } from "@/components/nido/move/MoveRuns";
import { ProjectsView } from "@/components/nido/ProjectsView";
import { TrashView } from "@/components/nido/trash/TrashView";
import { isTrashShow, type TrashShow } from "@nido/core/trash-shows";
import { HomeRoute } from "./HomeRoute";
import { newChatSearch } from "./chat-address";
import { validateModeSearch } from "./item-address";
import {
  ChatRoute,
  ItemRoute,
  NestTopRoute,
  NewChatRoute,
  PathRoute,
  TrashedEntryRoute,
} from "./item-routes";
import { NestLayout } from "./NestLayout";
import { NoTabsRoute } from "./NoTabsRoute";
import { NotFoundView } from "./NotFoundView";

/** Mount `MoveRuns` once per window, outside the Nest view and any extra panels. */
function RootPage() {
  const inPanel = useInPanel();
  return (
    <>
      <Outlet />
      {inPanel ? null : <MoveRuns />}
    </>
  );
}

const rootRoute = createRootRoute({
  component: RootPage,
  notFoundComponent: () => <NotFoundView fullPage />,
});

/** Opens the last Nest opened in this browser, or the first one. */
const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomeRoute });

/**
 * `/n/` is the same as `/`, for the installed app to start at. The app's scope is `/n/`, so HTML
 * preview addresses under `/v1` open in the browser.
 */
const nestsHomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/n/",
  component: HomeRoute,
});

const allowAppRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/allow/$code",
  component: function AllowAppRoute() {
    return <AllowAppPage code={allowAppRoute.useParams().code} />;
  },
});

/** `/n/<name>-<id>`: the Nest's workspace shell around its pages. */
const nestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/n/$nest",
  component: NestLayout,
});

const nestTopRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "/",
  validateSearch: validateModeSearch,
  component: NestTopRoute,
});

const projectsRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "projects",
  component: ProjectsView,
});

/**
 * Old links to the full list of pages now open the top of the Nest. Replace the history entry so
 * Back skips the redirect.
 */
const pagesRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "pages",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/n/$nest", params, replace: true });
  },
});

/**
 * `?show=pages` or `?show=projects` sets the Trash's switch to that list; without it, the switch is
 * on "All".
 */
const trashRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "trash",
  validateSearch: (search: Record<string, unknown>): { show?: Exclude<TrashShow, "all"> } =>
    isTrashShow(search.show) && search.show !== "all" ? { show: search.show } : {},
  component: TrashView,
});

/** `trash/<entry id>`: a trashed item, read-only, in a tab of its own. */
const trashedItemRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "trash/$entryId",
  component: TrashedEntryRoute,
});

/**
 * `chats/new` beats `chats/<chat id>`, and no chat ID is `new`. Its tab becomes the chat's once the
 * first message makes it. `?in=` is the Nest folder the Explorer had open.
 */
const newChatRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "chats/new",
  validateSearch: newChatSearch,
  component: NewChatRoute,
});

/** `chats/<chat id>`: a chat, in a tab of its own. */
const chatRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "chats/$chatId",
  component: ChatRoute,
});

/** `no-tabs`: the empty panel, while no tab is open. */
const noTabsRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "no-tabs",
  component: NoTabsRoute,
});

/** The path form, `open?path=`: gives the item an ID and moves to its address. */
const pathRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "open",
  validateSearch: (search: Record<string, unknown>) => ({
    path: typeof search.path === "string" ? search.path : ".",
    ...validateModeSearch(search),
  }),
  component: PathRoute,
});

/** An item's address, `<kind>/<title>-<id>`; only the ID decides what opens. */
const itemRoute = createRoute({
  getParentRoute: () => nestRoute,
  path: "$kind/$titleId",
  validateSearch: validateModeSearch,
  component: ItemRoute,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  nestsHomeRoute,
  allowAppRoute,
  nestRoute.addChildren([
    nestTopRoute,
    projectsRoute,
    pagesRoute,
    trashRoute,
    trashedItemRoute,
    newChatRoute,
    chatRoute,
    noTabsRoute,
    pathRoute,
    itemRoute,
  ]),
]);

/**
 * Search values stay strings, so `?path=2026` is a path and not a number. `/demo` passes `basepath`
 * so the same addresses work under it; stories and tests pass a memory history.
 */
export function createNidoRouter({
  history,
  basepath,
}: { history?: RouterHistory; basepath?: string } = {}) {
  return createRouter({
    routeTree,
    history,
    basepath,
    parseSearch: parseSearchWith((value) => value),
    stringifySearch: stringifySearchWith(JSON.stringify),
  });
}

export type NidoRouter = ReturnType<typeof createNidoRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: NidoRouter;
  }
  interface HistoryState {
    /** The tab, by its Nest and its own ID, that this step's page showed in (`WorkspaceShell`). */
    tab?: { nest: string; id: string };
    /**
     * Store the reading for an item opened by path in history state so saved and pasted URLs omit
     * it.
     */
    seen?: string;
  }
}
