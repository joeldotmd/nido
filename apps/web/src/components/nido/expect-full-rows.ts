import { expect, waitFor } from "storybook/test";

export async function expectFullRows(dialog: HTMLElement, rows: string[][]) {
  await waitFor(() => {
    const boxes = [...dialog.querySelectorAll("button:not([role=checkbox])")].map((button) => ({
      name: button.textContent,
      ...button.getBoundingClientRect().toJSON(),
    }));
    const tops = [...new Set(boxes.map(({ top }) => Math.round(top)))];
    const found = tops.map((top) => boxes.filter((box) => Math.round(box.top) === top));
    expect(found.map((row) => row.map(({ name }) => name))).toEqual(rows);
    const left = Math.min(...boxes.map((box) => box.left));
    const right = Math.max(...boxes.map((box) => box.right));
    for (const row of found) {
      expect(row[0].left).toBeCloseTo(left, 0);
      expect(row.at(-1)!.right).toBeCloseTo(right, 0);
    }
  });
}
