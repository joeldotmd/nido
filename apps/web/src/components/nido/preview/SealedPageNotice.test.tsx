import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SealedPageNotice } from "./SealedPageNotice";

afterEach(cleanup);

const PAGE = new URL("http://127.0.0.1:5173/v1/nests/nest-1/html-preview?path=a%2Fb.html");
const LINES = [
  "Outside links are disabled.",
  "Open the HTML file in your browser to follow links.",
];

function show(shown: boolean, page = PAGE) {
  const onDismiss = vi.fn();
  render(<SealedPageNotice shown={shown} page={page} onDismiss={onDismiss} />);
  return onDismiss;
}

describe("SealedPageNotice", () => {
  it("keeps an empty status region until the file tries to leave", () => {
    show(false);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("opens the file's sealed page in a new tab, with no opener or referrer", () => {
    show(true);
    for (const line of LINES) expect(screen.getByText(line)).toBeVisible();
    const open = screen.getByRole("link", { name: "Open in browser" });
    expect(open).toHaveAttribute("href", PAGE.href);
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers no tab for an address that isn't http or https", () => {
    show(true, new URL("file:///home/a.html"));
    for (const line of LINES) expect(screen.getByText(line)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open in browser" })).toBeNull();
  });

  it("goes on Dismiss", () => {
    const onDismiss = show(true);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
