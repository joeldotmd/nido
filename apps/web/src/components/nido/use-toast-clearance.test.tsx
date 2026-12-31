import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useToastClearance } from "./use-toast-clearance";

const keyboard = vi.hoisted(() => ({ open: false }));
vi.mock("@nido/ui", async (original) => ({
  ...(await original<object>()),
  useOnScreenKeyboard: () => keyboard.open,
}));
vi.mock("@/settings/settings-context", () => ({ useSettings: () => ({ snapshot: null }) }));

const at = (x: number, y: number, width: number, height: number) => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => new DOMRect(x, y, width, height);
  return element;
};
const clearance = () => document.documentElement.style.getPropertyValue("--toast-clearance");

function Clear({ element }: { element: HTMLElement | null }) {
  useToastClearance(element, { top: false, gap: 12 });
  return null;
}

beforeEach(() => {
  vi.stubGlobal("innerHeight", 768);
  const toasts = at(700, 752, 300, 0);
  toasts.dataset.slot = "toast-viewport";
  document.body.append(toasts);
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  keyboard.open = false;
  vi.unstubAllGlobals();
});

it("uses the largest toast offset and falls back to the next largest when an element disappears", () => {
  const box = at(400, 568, 600, 200);
  const button = at(900, 708, 40, 40);
  const beside = at(0, 708, 40, 40);
  const shown = render(<Clear element={box} />);
  expect(clearance()).toBe("196px");
  const others = render(
    <>
      <Clear element={button} />
      <Clear element={beside} />
    </>,
  );
  expect(clearance()).toBe("196px");
  shown.unmount();
  expect(clearance()).toBe("56px");
  others.unmount();
  expect(clearance()).toBe("");
});

it("clears the bottom offset when the on-screen keyboard moves toasts to the top", () => {
  const box = at(400, 568, 600, 200);
  const { rerender } = render(<Clear element={box} />);
  expect(clearance()).toBe("196px");
  keyboard.open = true;
  act(() => rerender(<Clear element={box} />));
  expect(clearance()).toBe("");
});
