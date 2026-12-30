import { Worker } from "node:worker_threads";
import type { MatchedText } from "./matching-lines.js";

// Matching runs on a separate thread so the child can detect a disconnect and exit
// when its parent dies, even if a match never finishes.
const thread = new Worker(new URL("./expression-thread.ts", import.meta.url));
thread.on("message", (found: MatchedText) => process.send?.(found));
thread.on("error", () => process.exit(1));
process.on("message", (message) => thread.postMessage(message));
process.on("disconnect", () => process.exit());
