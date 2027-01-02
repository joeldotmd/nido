import { timelineFromWindow } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { LONG_CODE_LIMIT, LONG_CODE_SHOWN_CHARACTERS, ReplyText } from "@nido/chats/screens";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import answers from "@/demo/chats-answers.json";

afterEach(cleanup);

/** The demo's Markdown reply, whole: headings, lists, a quote, a table, code and Arabic. */
const markdown = (() => {
  const window = answers.chats["CONV-000000000000000000000007"].timeline;
  if (!isTimelineWindow(window)) throw new Error("Unable to read the demo chats.");
  const reply = timelineFromWindow(window).items.find((item) => item.kind === "reply-text");
  if (!reply) throw new Error("The Markdown demo chat has no reply.");
  return reply.text;
})();

describe("ReplyText", () => {
  it("draws Markdown cut at every character without an error", () => {
    const errors = vi.spyOn(console, "error");
    const { rerender } = render(<ReplyText text="" />);
    for (let end = 1; end <= markdown.length; end += 1) {
      rerender(<ReplyText text={markdown.slice(0, end)} />);
    }
    expect(errors).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "Sign-in redirect fixed" })).toBeVisible();
    errors.mockRestore();
  });

  it("draws a path link that holds half an emoji", () => {
    render(<ReplyText text={'<a href="notes-\ud83d.md">the file</a>'} />);
    expect(screen.getByText("the file")).toBeVisible();
  });

  it("draws headings, lists and a quote as plain elements, for the Page's look", () => {
    const { container } = render(<ReplyText text={markdown} />);
    expect(container.firstElementChild).toHaveClass("nido-markdown");
    for (const element of container.querySelectorAll("h1, h2, h3, p, ul, ol, li, blockquote")) {
      expect(element.getAttribute("class")).toBeNull();
    }
    expect(screen.getByRole("heading", { level: 2, name: "What changed" })).toBeVisible();
    expect(container.querySelector("blockquote")).toHaveTextContent(
      "A redirect to another site is never followed.",
    );
  });

  it("draws a wide table in its own scrolling box, with its Copy, Download and Full screen", () => {
    const { container } = render(<ReplyText text={markdown} />);
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Route", "Before", "After", "Test"]);
    expect(within(table).getByText("/sign-in?next=/account/settings?tab=email")).toBeVisible();
    // The box around the table scrolls sideways, not the reply.
    expect(table.parentElement).toHaveClass("overflow-x-auto");
    expect(table.parentElement).not.toHaveAttribute("style");
    const wrapper = container.querySelector('[data-streamdown="table-wrapper"]');
    if (!(wrapper instanceof HTMLElement)) throw new Error("The table has no wrapper.");
    expect(
      within(wrapper)
        .getAllByRole("button")
        .map((button) => button.getAttribute("title")),
    ).toEqual(["Copy table", "Download table", "View fullscreen"]);
  });

  it("keeps only Copy on a code block, which reads left to right", () => {
    const { container } = render(<ReplyText text={markdown} />);
    const block = container.querySelector('[data-streamdown="code-block"]');
    if (!(block instanceof HTMLElement)) throw new Error("The reply has no code block.");
    expect(block).toHaveAttribute("dir", "ltr");
    expect(within(block).getByText("ts")).toBeVisible();
    expect(
      within(block)
        .getAllByRole("button")
        .map((button) => button.title),
    ).toEqual(["Copy Code"]);
  });

  it("shows no Copy where the browser has no clipboard, as on an address that isn't secure", () => {
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent, language: navigator.language });
    try {
      render(<ReplyText text={markdown} />);
      expect(screen.queryByTitle("Copy Code")).toBeNull();
      expect(screen.queryByTitle("Copy table")).toBeNull();
      expect(screen.getByTitle("Download table")).toBeVisible();
      expect(screen.getByTitle("View fullscreen")).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lets each paragraph and table cell take its direction from its own text", () => {
    const { container } = render(<ReplyText text={markdown} />);
    const arabic = screen.getByText(
      "تم الإصلاح. جميع الاختبارات ناجحة، ومنها ثلاثة اختبارات جديدة.",
    );
    expect(arabic).toHaveAttribute("dir", "auto");
    expect(container.querySelector("td")).toHaveAttribute("dir", "auto");
    // No one direction is forced on the whole reply.
    expect(container.querySelector("[dir='ltr'] p, [dir='rtl'] p")).toBeNull();
  });

  it("opens a link straight in a new tab", () => {
    render(<ReplyText text="See [the docs](https://example.com/docs)." />);
    const link = screen.getByRole("link", { name: "the docs" });
    expect(link).toHaveAttribute("href", "https://example.com/docs");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });

  it("never makes a link of an unsafe address, and shows a path as text without a chat", () => {
    const { container } = render(
      <ReplyText
        text={[
          "[a](javascript:alert(1))",
          "[b](JavaScript:12)",
          "[c](data:text/html,hi)",
          "[d](vbscript:x)",
          "[e](file:///etc/passwd)",
          '<a href="java&#10;script:alert(1)">f</a>',
          "[g](notes.md)",
        ].join("\n\n")}
      />,
    );
    expect(container.querySelector("a[href]")).toBeNull();
    expect(screen.getByText("g")).toBeVisible();
  });

  it("shows an image from Nido's own address, without a Download button", () => {
    const { container } = render(
      <ReplyText
        text={`![A chart](/files/chart.png) ![Same](${window.location.origin}/files/same.png)`}
      />,
    );
    const images = container.querySelectorAll("img");
    expect([...images].map((image) => image.getAttribute("alt"))).toEqual(["A chart", "Same"]);
    expect(images[0]).toHaveAttribute("src", "/files/chart.png");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("draws an image from another address as a link that loads nothing", () => {
    const { container } = render(
      <ReplyText
        text={[
          "![Build status](https://tracker.example/p.png?d=SECRET)",
          "",
          "![](https://tracker.example/no-alt.png)",
          "",
          '<img src="https://tracker.example/raw.png?d=2" alt="Raw">',
          "",
          '<picture><source srcset="https://tracker.example/s.png"><img src="https://tracker.example/pic.png" alt="Picture"></picture>',
        ].join("\n")}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByRole("link", { name: "Build status" });
    expect(link).toHaveAttribute("href", "https://tracker.example/p.png?d=SECRET");
    expect(link).toHaveAttribute("data-streamdown", "link");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noreferrer");
    expect(screen.getByRole("link", { name: "https://tracker.example/no-alt.png" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Raw" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Picture" })).toBeVisible();
  });

  it("treats addresses that only look like Nido's own as another site", () => {
    const { host, hostname, port } = window.location;
    const onPort = port ? `:${port}` : "";
    const addresses = [
      "//evil.example/a.png",
      `http://${hostname}.evil.example${onPort}/b.png`,
      `http://${hostname}%2Eevil.example${onPort}/c.png`,
      `http://${host}@evil.example/d.png`,
      `https://${hostname}${onPort}/e.png`,
      "data:image/png;base64,iVBORw0KGgo=",
      "blob:http://evil.example/0b1c",
    ];
    const { container } = render(
      <ReplyText
        text={addresses.map((address, index) => `![${index}](${address})`).join("\n\n")}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    // Each http(s) one links to the site it names, not to a path on Nido's own. A `data:` or
    // `blob:` one shows its description, marked as blocked.
    for (const name of ["0", "1", "2", "3", "4"]) {
      const href = screen.getByRole("link", { name }).getAttribute("href") ?? "";
      expect(new URL(href).origin).not.toBe(window.location.origin);
    }
    expect(screen.getByText("5 [blocked]")).toBeVisible();
  });

  it("keeps a linked image's link, with only the image's description inside", () => {
    const errors = vi.spyOn(console, "error");
    const { container } = render(
      <ReplyText
        text={[
          "[![build](https://img.shields.io/b.svg)](https://github.com/x)",
          "",
          '<a href="https://example.com/page"><img src="https://tracker.example/i.png" alt="Badge"></a>',
        ].join("\n")}
      />,
    );
    expect(container.querySelector("img, a a")).toBeNull();
    expect(screen.getByRole("link", { name: "build" })).toHaveAttribute(
      "href",
      "https://github.com/x",
    );
    expect(screen.getByRole("link", { name: "Badge" })).toHaveAttribute(
      "href",
      "https://example.com/page",
    );
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("drops a picture's sources, even around an image from Nido's own address", () => {
    const { container } = render(
      <ReplyText text='<picture><source srcset="https://tracker.example/s.png"><img src="/files/chart.png" alt="Chart"></picture>' />,
    );
    expect(container.querySelector("source")).toBeNull();
    expect(container.querySelector("img")).toHaveAttribute("src", "/files/chart.png");
  });

  it("leaves a half-streamed image to streamdown's placeholder", () => {
    const { container } = render(<ReplyText text="Done.\n\n![Build sta" />);
    expect(container.querySelector('[data-incomplete="true"]')).not.toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
  describe("a long code block", () => {
    /** A TypeScript block of `count` numbered lines, with the fence around it. */
    function tsBlock(count: number, width = 60) {
      const lines = Array.from({ length: count }, (_, i) =>
        `const line${i} = "${"x".repeat(width)}";`.slice(0, width),
      );
      return {
        code: lines.join("\n"),
        text: `Here it is:\n\n\`\`\`ts\n${lines.join("\n")}\n\`\`\`\n`,
      };
    }
    const drawnLines = (container: HTMLElement) =>
      container.querySelectorAll('[data-streamdown="code-block-body"] code > span').length;

    it("draws a block up to the limit whole, without the toggle", () => {
      const { code, text } = tsBlock(Math.floor(LONG_CODE_LIMIT / 61));
      expect(code.length).toBeLessThanOrEqual(LONG_CODE_LIMIT);
      const { container } = render(<ReplyText text={text} />);
      expect(drawnLines(container)).toBe(Math.floor(LONG_CODE_LIMIT / 61));
      expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
    });

    it("shows a block over the limit as its first 20 lines until it's opened", () => {
      const { code, text } = tsBlock(1842);
      expect(code.length).toBeGreaterThan(LONG_CODE_LIMIT);
      const { container } = render(<ReplyText text={text} />);
      expect(drawnLines(container)).toBe(20);
      const show = screen.getByRole("button", { name: "Show all 1,842 lines" });
      expect(show).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(show);
      expect(drawnLines(container)).toBe(1842);
      const fewer = screen.getByRole("button", { name: "Show fewer lines" });
      expect(fewer).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(fewer);
      expect(drawnLines(container)).toBe(20);
    });

    it("folds a block of a few very long lines to its first characters", () => {
      const drawnText = (container: HTMLElement) =>
        container.querySelector('[data-streamdown="code-block-body"] code')?.textContent ?? "";
      const row = `{"id":1,"name":"${"x".repeat(60)}"}`;
      const oneLine = `[${Array.from({ length: 800 }, () => row).join(",")}]`;
      expect(oneLine.length).toBeGreaterThan(LONG_CODE_LIMIT);
      const { container, unmount } = render(
        <ReplyText text={`\`\`\`json\n${oneLine}\n\`\`\`\n`} />,
      );
      expect(drawnText(container)).toBe(oneLine.slice(0, LONG_CODE_SHOWN_CHARACTERS));
      fireEvent.click(screen.getByRole("button", { name: "Show all 1 line" }));
      expect(drawnText(container)).toBe(oneLine);
      unmount();

      const fiveLines = Array.from({ length: 5 }, () => oneLine.slice(0, 12_000)).join("\n");
      const five = render(<ReplyText text={`\`\`\`json\n${fiveLines}\n\`\`\`\n`} />);
      expect(drawnText(five.container)).toBe(fiveLines.slice(0, LONG_CODE_SHOWN_CHARACTERS));
      expect(screen.getByRole("button", { name: "Show all 5 lines" })).toBeVisible();
    });

    it("copies the whole block, not only the lines it shows", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText, write: undefined } });
      try {
        const { code, text } = tsBlock(1842);
        render(<ReplyText text={text} />);
        fireEvent.click(screen.getByTitle("Copy Code"));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("grows while it streams in, then stays at 20 lines as the count rises", () => {
      const { text } = tsBlock(1842);
      const open = text.slice(0, text.length - "\n```\n".length);
      const { container, rerender } = render(<ReplyText text={open.slice(0, 600)} />);
      expect(drawnLines(container)).toBeLessThan(20);
      rerender(<ReplyText text={open.slice(0, LONG_CODE_LIMIT - 100)} />);
      expect(drawnLines(container)).toBeGreaterThan(800);
      rerender(<ReplyText text={open.slice(0, LONG_CODE_LIMIT + 6200)} />);
      expect(drawnLines(container)).toBe(20);
      expect(screen.getByRole("button", { name: /^Show all 9\d\d lines$/ })).toBeVisible();
      rerender(<ReplyText text={open} />);
      expect(drawnLines(container)).toBe(20);
      expect(screen.getByRole("button", { name: "Show all 1,842 lines" })).toBeVisible();
    });
  });
});
