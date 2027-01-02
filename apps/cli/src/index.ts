#!/usr/bin/env -S bun --no-env-file --tsconfig-override=/dev/null --config=/dev/null\c --config=nul --tsconfig-override=nul --conditions=" --config=/dev/null --tsconfig-override=/dev/null --conditions="
// Bun can load scripts and change the environment before this code runs.
// Bun uses the last value of each flag. The two config flags must both name the null device.
// Linux gives env -S the whole line. It stops at \c, leaving the first /dev/null pair.
// macOS splits at spaces before env runs. Quotes and \c are literal, so the last /dev/null pair wins.
// On Windows, Bun's link treats the quoted text as one --conditions value, leaving the nul pair.
// --conditions only holds the quotes. No package uses that condition.
import { isDaemonInstalled, moveDaemonToHome } from "@nido/daemon";
import { createCli } from "./cli";
import { contentAssess } from "./commands/content-adoption";
import {
  createContainerContent,
  createFileContent,
  createMarkdownContent,
} from "./commands/content-filesystem";
import { contentInspect } from "./commands/content-inspect";
import { contentList } from "./commands/content-list";
import {
  runListApps,
  runRemoveApp,
  runSetApp,
  type ConnectedAppsDeps,
} from "./commands/connected-apps";
import { runMcp } from "./commands/mcp";
import { projects } from "./commands/projects";
import { pages } from "./commands/pages";
import { contentFields, contentSet, contentUnset } from "./commands/fields";
import { contentItems } from "./commands/items";
import {
  inTerminal,
  runCreateField,
  runCreateView,
  runDeleteSetting,
  runRenameSetting,
} from "./commands/collection-setup";
import { find } from "./commands/find";
import { findText } from "./commands/find-text";
import { contentRead, contentReadById } from "./commands/content-read";
import { contentCreateChildPage, contentCreatePage, contentConvert } from "./commands/content-page";
import { contentCreateChildProject, contentCreateProject } from "./commands/content-project";
import {
  refreshCatalogAfterLocalMutationFallback,
  refreshCatalogForReadFallback,
  contentHistory,
  contentIdentify,
  contentCatalogRefresh,
  daemonControl,
} from "./commands/content-catalog";
import { contentTree } from "./commands/content-tree";
import { contentCopy, contentMove } from "./commands/content-transfer";
import { transferRecover } from "./commands/transfer-recover";
import { undoCommand } from "./commands/undo";
import { renameCommand } from "./commands/rename";
import { deleteCommand } from "./commands/delete";
import { trashAdd, trashEmpty, trashList, trashRestore } from "./commands/trash";
import { versions } from "./commands/versions";
import { lookBack } from "./commands/versions-look-back";
import { linksBroken } from "./commands/links";
import { useHome } from "./commands/home";
import { enterNest } from "./commands/nest-target";
import { processNestsDeps, runAdoptCommand, runUnregisterCommand } from "./commands/nests";
import { runSettingsCommand } from "./commands/settings";
import { setup } from "./commands/setup";
import { runWeb, webPair, webServiceSystem } from "./commands/web";
import { isWebServiceRunning, restartWebService } from "./commands/web-service";
import { webServiceControl } from "./commands/web-service-command";
import pkg from "../package.json";

const connectedAppsDeps: ConnectedAppsDeps = {
  env: process.env,
  interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  now: Date.now,
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
  setExitCode: (code) => {
    process.exitCode = code;
  },
};

const cli = createCli({
  version: pkg.version,
  setup,
  useHome: (path) =>
    useHome(path, {
      env: process.env,
      cwd: process.cwd(),
      print: (line) => console.log(line),
      printError: (line) => console.error(line),
      setExitCode: (code) => {
        process.exitCode = code;
      },
      monitor: {
        isInstalled: () => isDaemonInstalled(),
        move: async (fromHome, toHome) => {
          await moveDaemonToHome(fromHome, toHome);
        },
      },
      webApp: {
        isRunning: () => isWebServiceRunning(webServiceSystem()),
        restart: () => restartWebService(webServiceSystem()),
      },
    }),
  adopt: (folder, options) => runAdoptCommand(folder, options, processNestsDeps()),
  unregister: (name, options) => runUnregisterCommand(name, options, processNestsDeps()),
  contentInspect: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentInspect(...args);
  },
  contentList: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentList(...args);
  },
  projects: async (...args) => {
    await refreshCatalogForReadFallback();
    await projects(...args);
  },
  pages: async (...args) => {
    await refreshCatalogForReadFallback();
    await pages(...args);
  },
  find: async (...args) => {
    await refreshCatalogForReadFallback();
    await find(...args);
  },
  findText: async (...args) => {
    await refreshCatalogForReadFallback();
    await findText(...args);
  },
  contentRead: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentRead(...args);
  },
  contentReadById: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentReadById(...args);
  },
  contentTree: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentTree(...args);
  },
  createPage: async (...args) => {
    await contentCreatePage(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createChildPage: async (...args) => {
    await contentCreateChildPage(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createProject: async (...args) => {
    await contentCreateProject(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createChildProject: async (...args) => {
    await contentCreateChildProject(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createContainer: async (...args) => {
    await createContainerContent(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createFile: async (...args) => {
    await createFileContent(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  createMarkdown: async (...args) => {
    await createMarkdownContent(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  convert: async (...args) => {
    await contentConvert(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  assess: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentAssess(...args);
  },
  copy: contentCopy,
  move: contentMove,
  recover: transferRecover,
  undo: undoCommand,
  rename: async (...args) => {
    await renameCommand(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  trashAdd,
  trashList,
  trashRestore,
  trashEmpty,
  versions,
  lookBack,
  delete: deleteCommand,
  linksBroken,
  refreshCatalog: contentCatalogRefresh,
  enterNest: (name) =>
    enterNest(name, {
      env: process.env,
      chdir: (path) => process.chdir(path),
      printError: (line) => console.error(line),
    }),
  history: contentHistory,
  identify: contentIdentify,
  fields: async (path) => {
    await refreshCatalogForReadFallback();
    await contentFields(path);
  },
  set: async (...args) => {
    await contentSet(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  unset: async (...args) => {
    await contentUnset(...args);
    await refreshCatalogAfterLocalMutationFallback();
  },
  items: async (...args) => {
    await refreshCatalogForReadFallback();
    await contentItems(...args);
  },
  createField: async (...args) => {
    await inTerminal((deps) => runCreateField(...args, deps));
    await refreshCatalogAfterLocalMutationFallback();
  },
  createView: async (...args) => {
    await inTerminal((deps) => runCreateView(...args, deps));
    await refreshCatalogAfterLocalMutationFallback();
  },
  renameSetting: async (...args) => {
    await inTerminal((deps) => runRenameSetting(...args, deps));
    await refreshCatalogAfterLocalMutationFallback();
  },
  deleteSetting: async (...args) => {
    await inTerminal((deps) => runDeleteSetting(...args, deps));
    await refreshCatalogAfterLocalMutationFallback();
  },
  daemon: daemonControl,
  web: (options) => runWeb(options, pkg.version),
  webService: webServiceControl,
  webPair,
  mcp: () => runMcp(pkg.version),
  listApps: () => runListApps(connectedAppsDeps),
  removeApp: (word) => runRemoveApp(word, connectedAppsDeps),
  setApp: (word, choice, options) => runSetApp(word, choice, options, connectedAppsDeps),
  settings: (action, args) =>
    runSettingsCommand(action, args, {
      env: process.env,
      print: (line) => console.log(line),
      printError: (line) => console.error(line),
      setExitCode: (code) => {
        process.exitCode = code;
      },
    }),
  finishHumanOutput: () => {
    if (process.stdout.isTTY) process.stdout.write("\n\n");
  },
  printError: (message) => console.error(message),
  setExitCode: (code) => {
    process.exitCode = code;
  },
});

cli.parse();
