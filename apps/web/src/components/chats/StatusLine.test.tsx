import { StatusLine } from "@nido/chats/screens";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const since = "2026-12-21T09:00:00.000Z";

describe("StatusLine", () => {
  it("announces each status, then that the agent replied, and never the timer", () => {
    const { rerender } = render(
      <StatusLine
        status={{ words: "Reading login.ts", since }}
        replied={null}
        indicator="morphing-mark"
      />,
    );
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("Reading login.ts");
    rerender(
      <StatusLine
        status={{ words: "Running tests", since }}
        replied={null}
        indicator="morphing-mark"
      />,
    );
    expect(region.textContent).toBe("Running tests");
    rerender(<StatusLine status={null} replied="Claude Code replied" indicator="morphing-mark" />);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Claude Code replied");
  });

  it("skips the announcement for replies that finished before the chat opened", () => {
    render(<StatusLine status={null} replied="Claude Code replied" indicator="morphing-mark" />);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("skips the announcement for interrupted replies", () => {
    const { rerender } = render(
      <StatusLine status={{ words: "Writing", since }} replied={null} indicator="dot" />,
    );
    rerender(<StatusLine status={null} replied={null} indicator="dot" />);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("counts whole seconds from when the status started, once a second", () => {
    vi.useFakeTimers({ now: Date.parse(since) + 11_600 });
    render(
      <StatusLine status={{ words: "Running tests", since }} replied={null} indicator="dot" />,
    );
    expect(screen.getByText("11s")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText("12s")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(78_000));
    expect(screen.getByText("1m 30s")).toBeInTheDocument();
  });

  it("starts the timer at 0s, never in milliseconds", () => {
    vi.useFakeTimers({ now: Date.parse(since) + 250 });
    render(
      <StatusLine status={{ words: "Thinking", since }} replied={null} indicator="morphing-mark" />,
    );
    expect(screen.getByText("0s")).toBeInTheDocument();
  });
});
