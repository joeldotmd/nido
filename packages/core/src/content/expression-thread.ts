import { parentPort } from "node:worker_threads";
import { expressionMatcher } from "./expression-match.js";
import type { ExpressionInput, ExpressionMessage } from "./expression-runner.js";
import { LineMatcher } from "./matching-lines.js";

function lineMatcher({ source, caseSensitive, options }: ExpressionInput): LineMatcher {
  const expression = expressionMatcher(source, caseSensitive);
  if (expression.status === "invalid") throw new Error(expression.detail);
  return new LineMatcher(expression.matcher, options);
}

let lines: LineMatcher | undefined;
parentPort?.on("message", (message: ExpressionMessage) => {
  if (typeof message !== "string") lines = lineMatcher(message);
  else parentPort?.postMessage(lines?.match(message));
});
