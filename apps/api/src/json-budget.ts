import type { FieldValue } from "@nido/core";

/**
 * Limit the fields and issues of one page, or of one item in a Collection, to about a million JSON
 * characters. YAML aliases can repeat a long value many times even in a small file.
 */
const MOST_PER_PAGE = 16 * 64 * 1024;

const isList = (value: object): value is unknown[] => Array.isArray(value);

/** Field values, definitions and issues share one limit per page or Collection item. */
export class JsonBudget {
  private left = MOST_PER_PAGE;
  private replaced = false;
  // Track only the current path so we can tell a cycle from a repeated value.
  private readonly holders = new Set<object>();

  /** Whether a value was replaced with null, or something didn't fit. */
  get cut(): boolean {
    return this.replaced || this.left < 0;
  }

  /**
   * Replace circular references, Infinity and NaN with null, since JSON has none of them. Past the
   * limit, every value is null.
   */
  copy(value: unknown): unknown {
    if (this.left < 0) return null;
    const isHolder = typeof value === "object" && value !== null;
    // Count a comma and the JSON value. For lists and maps, count only the brackets
    // or braces here. We count the contents as we copy them.
    this.left -= 1 + (isHolder ? 2 : JSON.stringify(value).length);
    if (this.left < 0) return null;
    if (typeof value === "number" && !Number.isFinite(value)) {
      this.replaced = true;
      return null;
    }
    if (!isHolder) return value;
    if (this.holders.has(value)) {
      this.replaced = true;
      return null;
    }
    this.holders.add(value);
    const copied = isList(value)
      ? value.map((inside) => this.copy(inside))
      : Object.fromEntries(
          Object.entries(value).map(([key, inside]) => {
            this.left -= 1 + JSON.stringify(key).length;
            return [key, this.copy(inside)];
          }),
        );
    this.holders.delete(value);
    return copied;
  }

  /** Count this value against the limit and report whether it fit in full. */
  fits(value: unknown): boolean {
    this.copy(value);
    return this.left >= 0;
  }

  /**
   * A raw YAML value can contain cycles, so copy it one part at a time.
   * Keep a typed value only if it fits in full.
   */
  fieldValue(value: FieldValue): FieldValue {
    if (value.kind === "written") return { kind: "written", written: this.copy(value.written) };
    return this.fits(value) ? value : { kind: "written", written: null };
  }
}
