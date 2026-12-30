export type LineRange = { startLine: number; endLine: number };

export function lineRangeValue(value: unknown): LineRange | { problem: string } {
  const typed = String(value);
  const problem = (reason: string) => ({
    problem: `Unable to use \`--lines ${typed}\`: ${reason}.`,
  });
  const [, first, last = first] = /^(\d+)(?:-(\d+))?$/.exec(typed) ?? [];
  const startLine = Number(first);
  const endLine = Number(last);
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine)) {
    return problem("enter a line number or range, such as 10 or 10-20");
  }
  if (startLine === 0 || endLine === 0) return problem("enter 1 or higher");
  if (endLine < startLine) return problem("put the smaller number first");
  return { startLine, endLine };
}
