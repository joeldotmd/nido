const UNITS = [
  ["GB", 1024 ** 3],
  ["MB", 1024 ** 2],
  ["KB", 1024],
] as const;

type Round = "up" | "down" | "nearest";
const ROUND = { up: Math.ceil, down: Math.floor, nearest: Math.round };

/** With at most one decimal: "1.4", or "5" instead of "5.0". Whole KB, and never 0 for a file. */
function amount(bytes: number, unitBytes: number, round: Round): number {
  if (unitBytes === 1024) {
    const least = bytes > 0 && round !== "down" ? 1 : 0;
    return Math.max(least, ROUND[round](bytes / unitBytes));
  }
  return ROUND[round]((bytes / unitBytes) * 10) / 10;
}

/** The largest unit in which it isn't below 1, or KB. */
function unitFor(bytes: number, round: Round) {
  return UNITS.find(([, size]) => amount(bytes, size, round) >= 1) ?? UNITS[2];
}

/** A size such as "1.4 GB". Round up what someone must have free, so it's never too little. */
export function sizeText(bytes: number, round: Round = "nearest"): string {
  const [unit, size] = unitFor(bytes, round);
  return `${amount(bytes, size, round)} ${unit}`;
}

/** Two sizes in the unit of the larger one: "0.5 of 1.4 GB". */
export function sizeOfTotalText(bytes: number, totalBytes: number): string {
  const [unit, size] = unitFor(totalBytes, "nearest");
  const total = amount(totalBytes, size, "nearest");
  return `${Math.min(amount(bytes, size, "down"), total)} of ${total} ${unit}`;
}
