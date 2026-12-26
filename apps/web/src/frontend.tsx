/** React entrypoint loaded by the package-root `index.html`. */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { followScrollbarHover } from "./lib/scrollbar-hover";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Failed to find root element");
}

followScrollbarHover(document);

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
