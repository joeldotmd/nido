import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { ChatsLimits, type Dimensions } from "@nido/chats/contract";
import { loadPdf, PDF_ASSET_URLS } from "../nido/preview/pdf-reader";

/** Fit the whole page within the largest preview a sent message can show, in CSS pixels. */
const WIDEST = 600;
const TALLEST = 280;
const GIVE_UP_AFTER_MS = 5000;
/** Give pdf.js extra time on slow connections. A stalled download would block later PDFs. */
const GIVE_UP_LOADING_AFTER_MS = 30_000;

/**
 * The preview's URL and the page's size in points, after any rotation. A page over the size limit is
 * scaled down, since only its shape is used.
 */
export type FirstPage = { url: string; dimensions: Dimensions };

/** Keep up to 50 Nest PDF previews in order of use, with the most recent last. */
const MOST_KEPT = 50;
const drawn = new Map<string, FirstPage>();
/** Draw one PDF at a time. */
let last: Promise<unknown> = Promise.resolve();

/**
 * Returns a preview of the PDF's whole first page, or null on failure or cancellation
 * through `signal`. The caller must revoke the URL for a `File`. Callers share the URL for each Nest file.
 */
export function pdfFirstPage(
  source: File | string,
  signal: AbortSignal,
): Promise<FirstPage | null> {
  const turn = last.then(async () => {
    if (signal.aborted) return null;
    if (typeof source !== "string") return draw(source, signal);
    const known = drawn.get(source) ?? (await draw(source, signal));
    if (known !== null) keep(source, known);
    return known;
  });
  last = turn;
  return turn;
}

/** PDF previews already on screen stay visible after we revoke their URLs. */
function keep(source: string, page: FirstPage) {
  drawn.delete(source);
  drawn.set(source, page);
  const [oldest] = drawn;
  if (drawn.size <= MOST_KEPT || !oldest) return;
  drawn.delete(oldest[0]);
  URL.revokeObjectURL(oldest[1].url);
}

/** Never rejects. Stops the download on timeout or cancellation. */
async function draw(source: File | string, signal: AbortSignal): Promise<FirstPage | null> {
  let task: PDFDocumentLoadingTask | null = null;
  let render: RenderTask | null = null;
  let stop = () => {};
  const stopped = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  signal.addEventListener("abort", stop);
  let timer = setTimeout(stop, GIVE_UP_LOADING_AFTER_MS);
  let over = false;

  const picture = async (): Promise<FirstPage | null> => {
    const pdfjs = await loadPdf();
    if (over) return null;
    // Exclude the initial pdf.js download from the 5s limit.
    clearTimeout(timer);
    timer = setTimeout(stop, GIVE_UP_AFTER_MS);
    const from =
      typeof source === "string"
        ? // Without both settings, pdf.js keeps downloading the rest of the file.
          { url: source, disableAutoFetch: true, disableStream: true }
        : { data: new Uint8Array(await source.arrayBuffer()) };
    if (over) return null;
    task = pdfjs.getDocument({ ...from, ...PDF_ASSET_URLS });
    const page = await (await task.promise).getPage(1);
    if (over) return null;
    const natural = page.getViewport({ scale: 1 });
    const fit = Math.min(WIDEST / natural.width, TALLEST / natural.height);
    const viewport = page.getViewport({ scale: fit * (window.devicePixelRatio || 1) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    render = page.render({ canvas, viewport });
    await render.promise;
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (image === null || over) return null;
    const shrink = Math.min(1, ChatsLimits.dimension / Math.max(natural.width, natural.height));
    const side = (length: number) => Math.max(1, Math.round(length * shrink));
    return {
      url: URL.createObjectURL(image),
      dimensions: { width: side(natural.width), height: side(natural.height) },
    };
  };

  try {
    return await Promise.race([picture(), stopped]);
  } catch {
    return null;
  } finally {
    over = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    cancel(render);
    destroy(task);
  }
}

const cancel = (render: RenderTask | null) => render?.cancel();
const destroy = (task: PDFDocumentLoadingTask | null) => void task?.destroy().catch(() => {});
