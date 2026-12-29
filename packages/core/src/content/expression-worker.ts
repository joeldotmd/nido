import { parentPort, workerData } from "node:worker_threads";
import { expressionMatcher } from "./expression-match.js";
import type { ExpressionWorkerInput } from "./expression-runner.js";
import { LineMatcher } from "./matching-lines.js";

// Keep imports to a minimum so the worker starts quickly.
const { source, caseSensitive, options }: ExpressionWorkerInput = workerData;
const expression = expressionMatcher(source, caseSensitive);
if (expression.status === "invalid") throw new Error(expression.detail);
const lines = new LineMatcher(expression.matcher, options);
parentPort?.on("message", (text: string) => parentPort?.postMessage(lines.match(text)));
