import { loadRegisteredNests, sweepUploadLeftovers } from "@nido/core";

/**
 * Before accepting requests, sweep every registered Nest for interrupted uploads. Restore items
 * moved aside by Replace and remove other leftovers older than a day. Log actions and any items
 * left hidden. Log and skip failed Nests. Tests can substitute `sweep`.
 */
export async function sweepUploadsAtStart(
  homePath: string,
  log: (line: string) => void,
  sweep: typeof sweepUploadLeftovers = sweepUploadLeftovers,
): Promise<void> {
  for (const nest of await loadRegisteredNests(homePath)) {
    try {
      const { restored, removed, kept } = await sweep(nest.rootPath);
      for (const { from, to } of restored) {
        log(
          `Nest ${nest.slug}: put back \`${to}\` from an upload that didn't finish (\`${from}\`)`,
        );
      }
      for (const path of removed) {
        log(`Nest ${nest.slug}: removed \`${path}\`, left by an upload more than a day ago`);
      }
      for (const { temp, place } of kept) {
        log(
          `Nest ${nest.slug}: kept \`${temp}\`, the old \`${place}\` from an upload that didn't finish; something else has its name now, so it can't go back`,
        );
      }
    } catch (error) {
      log(
        `Nest ${nest.slug}: unable to clean up after stopped uploads: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
