import { composeStories } from "@storybook/react-vite";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import * as chatView from "./components/chats/ChatView.stories";
import * as contentsGrid from "./components/nido/ContentsGrid.stories";
import * as contentsTable from "./components/nido/ContentsTable.stories";
import * as fileCard from "./components/nido/preview/FileCard.stories";
import * as sidebarRowsSkeleton from "./components/nido/SidebarRowsSkeleton.stories";
import * as sourceViewerPlaceholder from "./components/nido/SourceViewerPlaceholder.stories";
import * as textSkeleton from "./components/nido/TextSkeleton.stories";
import * as simpleSetting from "./components/settings/SimpleSetting.stories";
import * as skeleton from "../../../packages/ui/src/components/skeleton.stories";

afterEach(cleanup);

// Every state that waits for the API: skeletons say nothing while they load.
const loadingStories = {
  ...prefixed("Skeleton", composeStories(skeleton)),
  ...prefixed("SidebarRows", composeStories(sidebarRowsSkeleton)),
  ...prefixed("Text", composeStories(textSkeleton)),
  ...prefixed("Source", composeStories(sourceViewerPlaceholder)),
  ChatViewLoading: composeStories(chatView).Loading,
  ContentsGridLoading: composeStories(contentsGrid).Loading,
  ContentsTableLoading: composeStories(contentsTable).Loading,
  FileCardLoading: composeStories(fileCard).Loading,
  SettingConnecting: composeStories(simpleSetting).Connecting,
};

function prefixed<T>(prefix: string, stories: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(stories).map(([name, story]) => [prefix + name, story]));
}

describe("loading states", () => {
  it.each(Object.entries(loadingStories))("%s shows no loading text", (_name, Story) => {
    const { container } = render(<Story />);
    expect(container.textContent).not.toMatch(/Loading|Connecting/i);
  });
});
