import { appendFileSync } from "node:fs";

// In hang mode, the delay outlasts the shutdown test.
const [log = "", mode, ...nestIds] = process.argv.slice(2);
appendFileSync(log, `start ${nestIds.join(" ")}\n`);
await new Promise((done) => setTimeout(done, mode === "hang" ? 60_000 : 300));
appendFileSync(log, "end\n");
