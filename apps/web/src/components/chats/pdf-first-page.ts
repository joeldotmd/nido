import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { loadPdf, PDF_ASSET_URLS } from "../nido/preview/pdf-reader";

/** The width and height of an attachment's square in CSS pixels. */
const SQUARE = 72;
const GIVE_UP_AFTER_MS = 5000;
/** Give pdf.js extra time on slow connections. A stalled download would block later PDFs. */
const GIVE_UP_LOADING_AFTER_MS = 30_000;

/** Cache previews of Nest PDFs by file URL until the page closes. */
const drawn = new Map<string, string>();
/** Draw one PDF at a time. */
let last: Promise<unknown> = Promise.resolve();

/**
 * Returns a preview URL for the top of the PDF's first page, or null on failure or cancellation
 * through `signal`. The caller must revoke the URL for a `File`. Callers share the URL for each Nest file.
 */
export function pdfFirstPage(source: File | string, signal: AbortSignal): Promise<string | null> {
  const turn = last.then(async () => {
    if (signal.aborted) return null;
    if (typeof source !== "string") return draw(source, signal);
    const known = drawn.get(source) ?? (await draw(source, signal));
    if (known !== null) drawn.set(source, known);
    return known;
  });
  last = turn;
  return turn;
}

/** Never rejects. Stops the download on timeout or cancellation. */
async function draw(source: File | string, signal: AbortSignal): Promise<string | null> {
  let task: PDFDocumentLoadingTask | null = null;
  let render: RenderTask | null = null;
  let stop = () => {};
  const stopped = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  signal.addEventListener("abort", stop);
  let timer = setTimeout(stop, GIVE_UP_LOADING_AFTER_MS);
  let over = false;

  const picture = async (): Promise<string | null> => {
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
    const side = Math.round(SQUARE * (window.devicePixelRatio || 1));
    const natural = page.getViewport({ scale: 1 });
    const scale = side / Math.min(natural.width, natural.height);
    // Center wide pages and crop tall pages at the bottom.
    const offsetX = (side - natural.width * scale) / 2;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    render = page.render({ canvas, viewport: page.getViewport({ scale, offsetX }) });
    await render.promise;
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    return image === null || over ? null : URL.createObjectURL(image);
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
