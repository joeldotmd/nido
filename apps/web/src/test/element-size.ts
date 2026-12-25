import { vi } from "vitest";

/**
 * Gives every element a size, which happy-dom leaves at 0, so lists that draw only the rows on
 * screen draw some. `vi.restoreAllMocks()` takes it back.
 */
export function stubElementSize({ width = 1024, height = 768 } = {}) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
}
