import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/** pdf.js and its viewer, loaded together the first time a PDF opens. */
export type PdfJs = {
  pdfjs: typeof import("pdfjs-dist");
  viewer: typeof import("pdfjs-dist/web/pdf_viewer.mjs");
};

/** Where the files pdf.js fetches as a PDF needs them are copied at build time (`vite.config.ts`). */
const assets = `${import.meta.env.BASE_URL}pdfjs/`;

/** The `getDocument` options that point pdf.js at those files. */
export const PDF_ASSET_URLS = {
  cMapUrl: `${assets}cmaps/`,
  standardFontDataUrl: `${assets}standard_fonts/`,
  wasmUrl: `${assets}wasm/`,
  iccUrl: `${assets}iccs/`,
};

let loading: Promise<PdfJs> | null = null;

/**
 * Loads pdf.js, its worker, its viewer and the viewer's styles once. A failed load is tried again
 * on the next call. The viewer reads `globalThis.pdfjsLib`, which pdf.js sets as it loads, so
 * pdf.js is imported first.
 */
export function loadPdfJs(): Promise<PdfJs> {
  loading ??= (async () => {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const [viewer] = await Promise.all([
      import("pdfjs-dist/web/pdf_viewer.mjs"),
      import("./pdf-viewer.css"),
    ]);
    return { pdfjs, viewer };
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}
