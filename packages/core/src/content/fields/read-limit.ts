import { fieldIssue, type FieldIssue } from "./field-definitions.js";
import type { Frontmatter } from "./spelling.js";

/** How much of any page's fields and views is read, in values and characters. */
const MOST_READ = 2 * 64 * 1024;

/** Describe what Core skipped when it reached the read limit. */
const stopped = (what: "fields" | "fields and views") =>
  `The page repeats too much through YAML aliases, so the rest of its ${what} aren't read.`;

/** Find the warning that Core stopped reading Collection fields or views. */
export const unreadRest = (issues: readonly FieldIssue[]): FieldIssue | undefined =>
  issues.find((issue) => issue.message === stopped("fields and views"));

/**
 * Counts what's read of one page's field definitions and views. A YAML alias can use a list again
 * and again, so a short page can hold more than there's time or memory to read. Past the limit,
 * reading stops: what was read stays, and an issue says so.
 */
export class ReadLimit {
  private readonly most: number;
  private left: number;

  /** At least twice what `page` writes out itself, so only aliases can go past it. */
  constructor(page: Frontmatter) {
    this.most = Math.max(MOST_READ, 2 * page.matter.length);
    this.left = this.most;
  }

  /** Whether reading has stopped. */
  get reached(): boolean {
    return this.left < 0;
  }

  /** Counts one value and the length of its texts; false once reading stops. */
  take(...texts: readonly unknown[]): boolean {
    this.left -= 1;
    for (const text of texts) if (typeof text === "string") this.left -= text.length;
    return !this.reached;
  }

  /**
   * The keys of `map`, a filter's part. It needs two at most, so each further one counts as a value:
   * looking at them all takes time too.
   */
  keysOf(map: Record<string, unknown>): string[] {
    const keys = Object.keys(map);
    this.left -= Math.max(0, keys.length - 2);
    return keys;
  }

  /**
   * `issues` up to the same length, then an issue for each limit that left something out. `what` is
   * what the page would have more of, and `unchecked` whether some of it wasn't checked for issues.
   */
  listed(
    issues: readonly FieldIssue[],
    what: "fields" | "fields and views",
    unchecked = false,
  ): FieldIssue[] {
    const listed: FieldIssue[] = [];
    let left = this.most;
    let more = unchecked;
    for (const issue of issues) {
      left -= issue.message.length;
      if (left < 0) {
        more = true;
        break;
      }
      listed.push(issue);
    }
    if (more) listed.push(fieldIssue(null, "The page has more problems than these."));
    if (this.reached) {
      listed.push(fieldIssue(null, stopped(what)));
    }
    return listed;
  }
}
