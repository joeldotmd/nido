import { DimensionsSchema } from "@nido/chats/contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => {
  type Opened = { url?: string; open(): void; fail(): void; destroyed: boolean };
  const opened: Opened[] = [];
  const size = { width: 100, height: 140 };
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({
      width: size.width * scale,
      height: size.height * scale,
    }),
    render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
  };
  const getDocument = ({ url }: { url?: string }) => {
    const { promise, resolve, reject } = Promise.withResolvers<{ getPage(): Promise<object> }>();
    const one: Opened = {
      url,
      open: () => resolve({ getPage: async () => page }),
      fail: () => reject(new Error("Invalid PDF")),
      destroyed: false,
    };
    opened.push(one);
    return {
      promise,
      destroy: async () => {
        one.destroyed = true;
      },
    };
  };
  /** Replace `loaded` with a pending promise to delay loading pdf.js. */
  const library = { loaded: Promise.resolve() };
  return { opened, getDocument, library, size };
});
vi.mock("../nido/preview/pdf-reader", () => ({
  PDF_ASSET_URLS: {},
  loadPdf: async () => {
    await pdf.library.loaded;
    return { getDocument: pdf.getDocument };
  },
}));

const { pdfFirstPage } = await import("./pdf-first-page");
const going = () => new AbortController().signal;
/** Waits until `count` PDFs have started loading. */
const opened = (count: number) => vi.waitFor(() => expect(pdf.opened).toHaveLength(count));

beforeEach(() => {
  pdf.opened.length = 0;
  Object.assign(pdf.size, { width: 100, height: 140 });
  pdf.library.loaded = Promise.resolve();
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob()));
  let made = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: () => `blob:${++made}`, revokeObjectURL: () => {} }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a PDF's first page", () => {
  it("draws one PDF at a time and reuses previews for files in the Nest", async () => {
    const first = pdfFirstPage("/raw/a.pdf", going());
    const second = pdfFirstPage("/raw/b.pdf", going());
    const again = pdfFirstPage("/raw/a.pdf", going());
    await opened(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pdf.opened).toHaveLength(1);
    pdf.opened[0]!.open();
    expect(await first).toEqual({ url: "blob:1", dimensions: { width: 100, height: 140 } });
    expect(pdf.opened[0]!.destroyed).toBe(true);
    await opened(2);
    pdf.opened[1]!.open();
    expect((await second)?.url).toBe("blob:2");
    expect((await again)?.url).toBe("blob:1");
    expect(pdf.opened.map(({ url }) => url)).toEqual(["/raw/a.pdf", "/raw/b.pdf"]);
  });

  it("scales a huge page down to a size the server accepts", async () => {
    Object.assign(pdf.size, { width: 1_440_000, height: 720_000 });
    const huge = pdfFirstPage("/raw/huge.pdf", going());
    await opened(1);
    pdf.opened[0]!.open();
    const dimensions = (await huge)?.dimensions;
    expect(dimensions).toEqual({ width: 1_000_000, height: 500_000 });
    expect(DimensionsSchema.safeParse(dimensions).success).toBe(true);
  });

  it("revokes the least recently used URL after 50 cached previews", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const show = async (name: string) => {
      const count = pdf.opened.length;
      const page = pdfFirstPage(name, going());
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (pdf.opened.length > count) pdf.opened[count]!.open();
      return (await page)!.url;
    };
    const names = Array.from({ length: 50 }, (_, place) => `/raw/kept-${place}.pdf`);
    const urls: string[] = [];
    for (const name of names) urls.push(await show(name));
    revoke.mockClear();
    // Reuse the first preview so the second is next to go.
    expect(await show(names[0]!)).toBe(urls[0]);
    await show("/raw/one-more.pdf");
    expect(revoke.mock.calls).toEqual([[urls[1]]]);
    expect(await show(names[0]!)).toBe(urls[0]);
    expect(await show(names[1]!)).not.toBe(urls[1]);
  });

  it("stops loading after 5s and starts the next PDF", async () => {
    vi.useFakeTimers();
    const slow = pdfFirstPage("/raw/slow.pdf", going());
    const next = pdfFirstPage("/raw/next.pdf", going());
    await vi.advanceTimersByTimeAsync(4900);
    expect(pdf.opened[0]!.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(await slow).toBeNull();
    expect(pdf.opened[0]!.destroyed).toBe(true);
    pdf.opened[1]!.open();
    expect((await next)?.url).toMatch(/^blob:/);
  });

  it("returns null and starts the next PDF if pdf.js doesn't load within 30s", async () => {
    vi.useFakeTimers();
    pdf.library.loaded = new Promise(() => {});
    let ended = false;
    const stuck = pdfFirstPage("/raw/stuck.pdf", going());
    void stuck.then(() => (ended = true));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(ended).toBe(false);
    pdf.library.loaded = Promise.resolve();
    const next = pdfFirstPage("/raw/after.pdf", going());
    await vi.advanceTimersByTimeAsync(1100);
    expect(await stuck).toBeNull();
    expect(pdf.opened.map(({ url }) => url)).toEqual(["/raw/after.pdf"]);
    pdf.opened[0]!.open();
    expect((await next)?.url).toMatch(/^blob:/);
  });

  it("returns null for an unreadable PDF and retries on the next request", async () => {
    const failed = pdfFirstPage("/raw/broken.pdf", going());
    await opened(1);
    pdf.opened[0]!.fail();
    expect(await failed).toBeNull();
    const retried = pdfFirstPage("/raw/broken.pdf", going());
    await opened(2);
    pdf.opened[1]!.open();
    expect((await retried)?.url).toMatch(/^blob:/);
  });

  it("stops loading a canceled PDF and skips one canceled while waiting", async () => {
    const [one, two] = [new AbortController(), new AbortController()];
    const first = pdfFirstPage("/raw/one.pdf", one.signal);
    const second = pdfFirstPage("/raw/two.pdf", two.signal);
    await opened(1);
    two.abort();
    one.abort();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(pdf.opened).toHaveLength(1);
    expect(pdf.opened[0]!.destroyed).toBe(true);
  });
});
