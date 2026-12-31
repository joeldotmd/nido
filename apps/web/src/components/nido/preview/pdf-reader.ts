import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

type Pdf = typeof import("pdfjs-dist");

/** pdf.js and its viewer, loaded together the first time a PDF opens. */
export type PdfJs = {
  pdfjs: Pdf;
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

let loadingPdf: Promise<Pdf> | null = null;
let loading: Promise<PdfJs> | null = null;

/**
 * Loads pdf.js once without the viewer and sets the worker URL.
 * Retries on the next call if loading fails.
 */
export function loadPdf(): Promise<Pdf> {
  loadingPdf ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs;
  });
  loadingPdf.catch(() => {
    loadingPdf = null;
  });
  return loadingPdf;
}

/**
 * Loads pdf.js, the viewer, and its styles once. Retries on the next call if loading fails.
 * Import pdf.js first because it sets `globalThis.pdfjsLib`, which the viewer reads.
 */
export function loadPdfJs(): Promise<PdfJs> {
  loading ??= (async () => {
    const pdfjs = await loadPdf();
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
