// Node-only helpers for tests. The Web app never imports this entry.
// Holding a Nest's catalog lock shows what waits on it.
export { acquireCatalogLock } from "../content/catalog-state.js";
// Node's file system, for a test to wrap and stop a move partway.
export { nodeFileSystem } from "../filesystem/filesystem.js";
// What a process runs, for a test to say why it wasn't recognized.
export { processCommandLine } from "../filesystem/process-command-line.js";
export { writeGitRepository } from "./git-repository.js";
export { hostileFolder, type HostileFolder, linkProgram } from "./hostile-folder.js";
// Simulate a crash while an undo moves an item.
export { killedUndo } from "./killed-undo.js";
export { temporaryLocatorEnv, useTemporaryHome } from "./home-locator-env.js";
export {
  buildSampleHome,
  type SampleHome,
  type SampleHomeOptions,
  type SampleNest,
  sequentialIdFactory,
  setSampleTimes,
} from "./sample-home.js";
export { canLockFolders } from "./unreadable-folder.js";
export { largePageBody } from "./sample-home-content.js";
// Saves a version of a test Nest, for tests of what reads them.
export { saveTestVersion } from "../versioning/test-save.js";
