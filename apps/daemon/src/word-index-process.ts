import { plainFileErrorReason, updateWordIndexes } from "@nido/core";

const [homePath, ...nestIds] = process.argv.slice(2);
if (!homePath) throw new Error("Unable to update word indexes: the Home path is missing.");

// Raw errors can contain page text. Log only the reason.
try {
  for await (const { nest, result } of updateWordIndexes(homePath, new Set(nestIds))) {
    if (typeof result === "string") continue;
    const reason = plainFileErrorReason(result.error);
    console.error(`Unable to update the word index for Nest \`${nest.slug}\`: ${reason}.`);
  }
} catch (error) {
  console.error(`Unable to update word indexes: ${plainFileErrorReason(error)}.`);
  process.exitCode = 1;
}
