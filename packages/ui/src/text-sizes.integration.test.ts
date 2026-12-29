import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { componentFiles, repoRoot } from "./testing/component-files";

// Interface text follows the selected style. List the files that use `text-ui-base`, `text-ui-sm`,
// or `text-ui-xs` so new uses get reviewed.

const fixedText = /(?<![\w-])text-ui-(?:base|sm|xs)(?![\w-])/;

const nido = "apps/web/src/components/nido";
const settings = "apps/web/src/components/settings";
const chats = "packages/chats/src/screens";

/**
 * Keep fixed sizes for page and folder contents, previews, messages that fill a panel, and the
 * right side of Settings.
 */
const pageContent = [
  "apps/web/src/App.tsx",
  "apps/web/src/routes/HomeRoute.tsx",
  "apps/web/src/routes/NotFoundView.tsx",
  "apps/web/src/routes/item-routes.tsx",
  "apps/web/src/sign-in/SignInPage.tsx",
  `${nido}/ContentsGrid.tsx`,
  `${nido}/ContentsMode.tsx`,
  `${nido}/ContentsTable.tsx`,
  `${nido}/EmptyPanel.tsx`,
  `${nido}/EmptyTabsPanel.tsx`,
  `${nido}/PagesView.tsx`,
  `${nido}/ProjectsView.tsx`,
  `${nido}/collection/CellInput.tsx`,
  `${nido}/collection/ChoiceChip.tsx`,
  `${nido}/collection/CollectionTable.tsx`,
  `${nido}/collection/TitleCell.tsx`,
  `${nido}/collection/ValueCell.tsx`,
  `${nido}/preview/AudioViewer.tsx`,
  `${nido}/preview/FileCard.tsx`,
  `${nido}/trash/TrashTable.tsx`,
  `${nido}/trash/TrashView.tsx`,
  `${settings}/IconPicker.tsx`,
  `${settings}/IconRoleSettings.tsx`,
  `${settings}/LayoutSetting.tsx`,
  `${settings}/SettingsWindow.tsx`,
  `${settings}/StyleTemplateSetting.tsx`,
  `${settings}/devices/AddDevice.tsx`,
  `${settings}/devices/DialogError.tsx`,
];

/** Remove each file when its text follows the selected style. */
const notFixedYet = [
  `${nido}/DetailsView.tsx`,
  `${nido}/DevBuildStrip.tsx`,
  `${nido}/EditorActions.tsx`,
  `${nido}/LoadError.tsx`,
  `${nido}/SaveStatusIndicator.tsx`,
  `${chats}/AgentInstall.tsx`,
  `${chats}/FolderChip.tsx`,
  `${chats}/JumpToLatest.tsx`,
  `${chats}/MessageBox.tsx`,
  `${chats}/PermissionCard.tsx`,
  `${chats}/RecordRow.tsx`,
  `${chats}/ReplyState.tsx`,
  `${chats}/StatusLine.tsx`,
  `${chats}/StepDetail.tsx`,
  `${chats}/StepRow.tsx`,
  `${chats}/SummaryRow.tsx`,
  `${chats}/ThinkingRow.tsx`,
  `${chats}/Timeline.tsx`,
  `${chats}/TodoList.tsx`,
  `${chats}/TurnFooter.tsx`,
  `${chats}/WaitingMessages.tsx`,
];

test("only the listed files use fixed text sizes", () => {
  // Skip `cn.ts` because it registers the size classes without applying them to text.
  const found = componentFiles().filter(
    (file) =>
      file !== "packages/ui/src/cn.ts" &&
      fixedText.test(readFileSync(path.join(repoRoot, file), "utf8")),
  );
  // Compare both lists in full so the test also catches files that no longer use a fixed size.
  expect(found.sort()).toEqual([...pageContent, ...notFixedYet].sort());
});
