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
  `${nido}/allow-app/AllowAppPage.tsx`,
  `${nido}/allow-app/MessagesToTry.tsx`,
  `${nido}/collection/CellInput.tsx`,
  `${nido}/collection/ChoiceChip.tsx`,
  `${nido}/collection/CollectionTable.tsx`,
  `${nido}/collection/TitleCell.tsx`,
  `${nido}/collection/ValueCell.tsx`,
  `${nido}/preview/AudioViewer.tsx`,
  `${nido}/preview/FileCard.tsx`,
  `${nido}/properties/PageProperties.tsx`,
  `${nido}/properties/Problem.tsx`,
  `${nido}/properties/PropertiesLine.tsx`,
  `${nido}/properties/PropertyValue.tsx`,
  `${nido}/trash/TrashTable.tsx`,
  `${nido}/trash/TrashView.tsx`,
  `${settings}/GlassTransparencySetting.tsx`,
  `${settings}/IconPicker.tsx`,
  `${settings}/IconRoleSettings.tsx`,
  `${settings}/LayoutSetting.tsx`,
  `${settings}/SettingsWindow.tsx`,
  `${settings}/StyleTemplateSetting.tsx`,
  `${settings}/devices/AddDevice.tsx`,
  `${settings}/devices/DialogError.tsx`,
  `${chats}/ItemParts.tsx`,
  `${chats}/SentFiles.tsx`,
];

/** Remove each file when its text follows the selected style. */
const notFixedYet = [
  `${nido}/DetailsView.tsx`,
  `${nido}/DevBuildStrip.tsx`,
  `${nido}/EditorActions.tsx`,
  `${nido}/LoadError.tsx`,
  `${nido}/SaveStatusIndicator.tsx`,
  "packages/ui/src/components/calendar.tsx",
  `${chats}/FolderChip.tsx`,
  `${chats}/JumpToLatest.tsx`,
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

/**
 * Open PRs can add these files or give them fixed text sizes in any order. After each PR merges,
 * move files that use fixed sizes to the appropriate list above and drop the rest.
 */
const inProgress = [
  `${nido}/SidebarRowsSkeleton.tsx`,
  `${nido}/collection/ChoiceMenu.tsx`,
  `${nido}/collection/ChoicePicker.tsx`,
  `${nido}/collection/CollectionMode.tsx`,
  `${nido}/collection/CollectionText.tsx`,
  `${nido}/collection/ViewTabs.tsx`,
  `${settings}/DictationSettings.tsx`,
  `${settings}/SpeechModelFacts.tsx`,
  `${chats}/Attachments.tsx`,
];

test("only the listed files use fixed text sizes", () => {
  const files = componentFiles();
  // Skip `cn.ts` because it registers the size classes without applying them to text.
  const found = files.filter(
    (file) =>
      file !== "packages/ui/src/cn.ts" &&
      !inProgress.includes(file) &&
      fixedText.test(readFileSync(path.join(repoRoot, file), "utf8")),
  );
  // Ignore deleted files so the PR that removes one can merge independently. Compare the remaining
  // lists in full to catch files that no longer use fixed sizes.
  const listed = [...pageContent, ...notFixedYet].filter((file) => files.includes(file));
  expect(found.sort()).toEqual(listed.sort());
});
