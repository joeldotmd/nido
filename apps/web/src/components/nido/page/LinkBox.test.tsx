import type { ItemSummary } from "@nido/core/content-contract";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageSummary } from "@/test/page-summary";
import { LinkBox, type LinkBoxStart } from "./LinkBox";
import { REFUSAL_PAUSE_MS } from "./link-box-rules";

const anchor = { getBoundingClientRect: () => new DOMRect(10, 10, 80, 20) };

function open(start: LinkBoxStart = { kind: "empty" }, withText = false) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <LinkBox
      start={start}
      withText={withText}
      anchor={anchor}
      onApply={onApply}
      onClose={onClose}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Link" });
  const apply = screen.getByRole("button", { name: "Apply" });
  return { field, apply, onApply, onClose };
}

/** Lets the box open: its focus moves a frame later. */
const opened = () => act(() => vi.advanceTimersByTimeAsync(20));

/** Types `value` into `field` as one change, as a paste does. */
const put = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

const isDimmed = (button: HTMLElement) =>
  button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("LinkBox", () => {
  it("with text selected: one field, its label for screen readers only, focused", async () => {
    const { field, apply } = open();
    await opened();
    expect(field).toHaveAttribute("placeholder", "Page name or link");
    expect(field).toHaveFocus();
    expect(screen.getByText("Link")).toHaveClass("sr-only");
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
    expect(isDimmed(apply)).toBe(true);
  });

  it("has the focus as soon as it shows, so nothing typed right after Ctrl/⌘+K goes elsewhere", () => {
    const { field } = open({ kind: "address", href: "https://example.com/tram-tickets" });
    expect(field).toHaveFocus();
    expect(field).toHaveProperty("selectionEnd", "https://example.com/tram-tickets".length);
  });

  it("dims Apply, and Enter does nothing, until the field holds a link", () => {
    const { field, apply, onApply } = open();
    for (const text of ["tramm", "example.com", "javasc", "Packing list"]) {
      put(field, text);
      expect(isDimmed(apply)).toBe(true);
      fireEvent.keyDown(field, { key: "Enter" });
    }
    expect(onApply).not.toHaveBeenCalled();
    put(field, "www.example.com/tram");
    expect(isDimmed(apply)).toBe(false);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onApply).toHaveBeenLastCalledWith({ href: "https://www.example.com/tram", text: null });
    put(field, "tel:+15550100");
    fireEvent.click(apply);
    expect(onApply).toHaveBeenLastCalledWith({ href: "tel:+15550100", text: null });
  });

  it("with nothing selected: Link first, then Text, both labelled", () => {
    const { field, onApply } = open({ kind: "empty" }, true);
    const words = screen.getByRole("textbox", { name: "Text" });
    expect(words).toHaveAttribute("placeholder", "Text");
    expect(screen.getByText("Link")).not.toHaveClass("sr-only");
    put(field, "https://example.com/tram-tickets");
    put(words, "Tram tickets");
    fireEvent.keyDown(words, { key: "Enter" });
    expect(onApply).toHaveBeenCalledWith({
      href: "https://example.com/tram-tickets",
      text: "Tram tickets",
    });
  });

  it("Edit on a web link: the address, selected", async () => {
    const { field } = open({ kind: "address", href: "https://example.com/tram-tickets" });
    await opened();
    expect(field).toHaveValue("https://example.com/tram-tickets");
    expect(field).toHaveFocus();
    expect(field).toHaveProperty("selectionStart", 0);
    expect(field).toHaveProperty("selectionEnd", "https://example.com/tram-tickets".length);
  });

  it("Edit on a link to a Page: its name as a chip, which the cross clears", async () => {
    const { field, apply, onApply } = open({
      kind: "chip",
      icon: <span data-testid="icon" />,
      name: "Packing list",
    });
    expect(screen.getByText("Packing list")).toBeInTheDocument();
    expect(screen.getByTestId("icon")).toBeInTheDocument();
    expect(field).toHaveValue("");
    expect(isDimmed(apply)).toBe(false);
    // Apply with the chip changes nothing.
    fireEvent.click(apply);
    expect(onApply).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await opened();
    expect(screen.queryByText("Packing list")).toBeNull();
    expect(field).toHaveFocus();
    expect(isDimmed(apply)).toBe(true);
    put(field, "https://example.com/list");
    fireEvent.click(apply);
    expect(onApply).toHaveBeenLastCalledWith({ href: "https://example.com/list", text: null });
  });

  it("typing over a chip replaces it", () => {
    const { field } = open({ kind: "chip", icon: null, name: "Packing list" });
    put(field, "h");
    expect(screen.queryByText("Packing list")).toBeNull();
    expect(field).toHaveValue("h");
  });

  it("shows a refusal once a refused kind is whole and typing has paused, never letter by letter", async () => {
    const { field, apply, onApply } = open();
    const line = "Links that run code are not allowed due to security reasons.";
    put(field, "javascript:");
    await act(() => vi.advanceTimersByTimeAsync(REFUSAL_PAUSE_MS - 1));
    expect(screen.queryByText(line)).toBeNull();
    // Still typing: the pause starts again.
    put(field, "javascript:a");
    await act(() => vi.advanceTimersByTimeAsync(REFUSAL_PAUSE_MS - 1));
    expect(screen.queryByText(line)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(line);
    expect(isDimmed(apply)).toBe(true);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onApply).not.toHaveBeenCalled();
    // While the kind stays refused, the line stays as typing goes on.
    put(field, "javascript:al");
    expect(screen.getByText(line)).toBeInTheDocument();
    // Once it isn't, the line goes at once.
    put(field, "javasc");
    expect(screen.queryByText(line)).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid");
  });

  it("refuses a file on this computer and a pasted address after the same pause", async () => {
    open({ kind: "address", href: "file:///home/me/tickets.pdf" });
    const line = "The browser blocks links to files on this computer.";
    expect(screen.queryByText(line)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(REFUSAL_PAUSE_MS));
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("refuses an Office link, with the reason its link gives", async () => {
    const { field, apply } = open({ kind: "address", href: "ms-word:ofe|u|a.docx" });
    await act(() => vi.advanceTimersByTimeAsync(REFUSAL_PAUSE_MS));
    expect(
      screen.getByText(
        "Links that open Office apps are not allowed due to browser security reasons.",
      ),
    ).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(isDimmed(apply)).toBe(true);
  });

  it("Escape closes it", () => {
    const { field, onClose } = open();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("the Link box's Page search", () => {
  const pages = [
    pageSummary("Packing list.md"),
    pageSummary("camping/2025/Packing list.md"),
    pageSummary("ideas/Backpacking routes.md"),
    pageSummary("Budget.md"),
  ];

  /**
   * With `held`, a search answers only on the "Answer" button. "Read again" sends the same Pages
   * anew.
   */
  function Searching({
    held = false,
    onQuery,
    onPick,
  }: {
    held?: boolean;
    onQuery(query: string): void;
    onPick(page: ItemSummary, text: string | null): void;
  }) {
    const [query, setQuery] = useState("");
    const [answered, setAnswered] = useState("");
    const [reads, setReads] = useState(0);
    const shown = held ? answered : query;
    const found = useMemo(() => {
      const wanted = shown.toLowerCase();
      const matching = pages.filter((page) => page.name.toLowerCase().includes(wanted));
      return shown === "" ? null : { query: shown, pages: matching, reads };
    }, [shown, reads]);
    return (
      <>
        <button type="button" onClick={() => setAnswered(query)}>
          Answer
        </button>
        <button type="button" onClick={() => setReads((count) => count + 1)}>
          Read again
        </button>
        <LinkBox
          start={{ kind: "empty" }}
          withText={false}
          anchor={anchor}
          onApply={vi.fn()}
          onClose={vi.fn()}
          pageSearch={{
            found: found === null ? null : { query: found.query, pages: found.pages },
            nestName: "Personal",
            onQuery: (next) => {
              onQuery(next);
              setQuery(next);
            },
            onPick,
          }}
        />
      </>
    );
  }

  function searching(held = false) {
    const onQuery = vi.fn<(query: string) => void>();
    const onPick = vi.fn<(page: ItemSummary, text: string | null) => void>();
    render(<Searching held={held} onQuery={onQuery} onPick={onPick} />);
    const field = screen.getByRole("textbox", { name: "Link" });
    const rows = () => screen.queryAllByRole("option");
    const answer = () => fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    const readAgain = () => fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    return { field, onQuery, onPick, rows, answer, readAgain };
  }

  it("shows no Pages while its field is empty", () => {
    const { field, onQuery, rows } = searching();
    expect(onQuery).toHaveBeenLastCalledWith("");
    put(field, "pack");
    put(field, "");
    expect(onQuery).toHaveBeenLastCalledWith("");
    expect(rows()).toHaveLength(0);
    expect(screen.queryByText("No Pages match.")).toBeNull();
  });

  it("finds Pages by the letters typed, each with its folder under its name, the first picked", () => {
    const { field, onQuery, rows } = searching();
    put(field, " pack ");
    expect(onQuery).toHaveBeenLastCalledWith("pack");
    const shown = rows();
    expect(shown.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Packing list.md",
      "Packing list.md",
      "Backpacking routes.md",
    ]);
    // Two Pages with one name are told apart by their folders; the Nest's top by its name.
    expect(within(shown[0]!).getByText("Personal")).toBeTruthy();
    expect(within(shown[1]!).getByText("camping/2025")).toBeTruthy();
    expect(shown[0]).toHaveAttribute("aria-selected", "true");
    expect(field).toHaveAttribute("aria-activedescendant", shown[0]!.id);
  });

  it("says No Pages match. for letters that match no Page", () => {
    const { field, rows } = searching();
    put(field, "tramm");
    expect(rows()).toHaveLength(0);
    expect(screen.getByText("No Pages match.")).toBeTruthy();
  });

  it("shows no Pages and no 'No Pages match.' while the field holds a link, of any kind", () => {
    const { field, onQuery, rows } = searching();
    for (const link of [
      "https://example.com/tram-tickets",
      "www.example.com",
      "mailto:a@example.com",
      "javascript:alert(1)",
    ]) {
      put(field, link);
      expect(onQuery).toHaveBeenLastCalledWith("");
      expect(rows()).toHaveLength(0);
      expect(screen.queryByText("No Pages match.")).toBeNull();
    }
  });

  it("picks a Page with Enter, after the arrow keys, or with a click", () => {
    const { field, onPick, rows } = searching();
    put(field, "pack");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(rows()[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith(pages[1], null);
    fireEvent.click(rows()[2]!);
    expect(onPick).toHaveBeenLastCalledWith(pages[2], null);
  });

  it("Enter before the letters' search answers waits for it, and picks from its Pages", () => {
    const { field, onPick, rows, answer } = searching(true);
    put(field, "b");
    answer();
    expect(rows()[0]).toHaveAccessibleName("Backpacking routes.md");
    // "bu" finds only "Budget.md"; the rows shown are still the ones "b" found.
    put(field, "bu");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onPick).not.toHaveBeenCalled();
    answer();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith(pages[3], null);
  });

  it("keeps the marked Page when the same letters' Pages are read again", () => {
    const { field, onPick, rows, readAgain } = searching();
    put(field, "pack");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    readAgain();
    expect(rows()[2]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith(pages[2], null);
    // New letters mark the first again.
    put(field, "packing");
    expect(rows()[0]).toHaveAttribute("aria-selected", "true");
  });
});
