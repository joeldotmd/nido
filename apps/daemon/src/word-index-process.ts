import { plainFileErrorReason, updateWordIndexes } from "@nido/core";
import { REPOSITORIES } from "./word-index.js";

const [homePath, ...changed] = process.argv.slice(2);
if (!homePath) throw new Error("Unable to update word indexes: the Home path is missing.");

// Raw errors can contain page text. Log only the reason.
try {
  const wanted = { nestIds: new Set(changed), repositories: changed.includes(REPOSITORIES) };
  for await (const { kind, name, result } of updateWordIndexes(homePath, wanted)) {
    if (typeof result === "string") continue;
    const reason = plainFileErrorReason(result.error);
    const place = kind === "nest" ? "Nest" : "repository";
    console.error(`Unable to update the word index for the ${place} \`${name}\`: ${reason}.`);
  }
} catch (error) {
  console.error(`Unable to update word indexes: ${plainFileErrorReason(error)}.`);
  process.exitCode = 1;
}
