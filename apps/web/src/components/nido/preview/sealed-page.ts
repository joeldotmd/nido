// The API seals an HTML file itself (`sealedHtmlPolicy()` in `apps/api/src/file-routes.ts`): an
// opaque origin and no requests out. That can't stop the frame navigating itself, to another site
// or to Nido. So this holder page's `frame-src` allows only the file's own sealed route, without a
// policy on the whole Web app.

/** `&`, `"`, `<` and `>` as entities, for text inside an attribute or an element. */
function escapeHtml(text: string): string {
  return text.replace(/[&"<>]/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * The `frame-src` source for `page`: its origin and exact path. CSP never matches a query, so every
 * sealed file of the Nest matches, and nothing else. `;` and `,` would end the directive or the
 * policy, so they're percent-encoded; CSP decodes both sides before comparing. An origin CSP can't
 * name, such as `http://[::1]:5173`, makes the source invalid, and the frame then loads nothing.
 */
export function frameSource(page: URL): string {
  return (
    page.origin + page.pathname.replace(/[;,\s]/g, (character) => encodeURIComponent(character))
  );
}

export type SealedPageOptions = {
  /** The frame's accessible name: the file's name. */
  title: string;
  /** Lets the file's scripts run in the frame. Off, the page shows its layout and text only. */
  runScripts: boolean;
};

/**
 * The holder page for `page`, the file's absolute sealed URL, as the `srcdoc` of Preview's frame.
 * It runs no script of its own. The inner frame's `sandbox` must never get `allow-same-origin`,
 * `allow-popups`, `allow-forms`, `allow-modals` or `allow-top-navigation`, so the file can't reach
 * Nido, open windows or dialogs, post forms or move the Web app.
 */
export function sealedPageHolder(page: URL, { title, runScripts }: SealedPageOptions): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; frame-src ${frameSource(page)}`;
  const sandbox = runScripts ? "allow-scripts" : "";
  // A page with no background of its own shows white, as a browser opens it, in either theme.
  const style =
    "html,body{margin:0;height:100%;background:#fff;color-scheme:light}" +
    "iframe{display:block;width:100%;height:100%;border:0}";
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}">` +
    `<style>${style}</style></head><body>` +
    `<iframe src="${escapeHtml(page.href)}" title="${escapeHtml(title)}" sandbox="${sandbox}" referrerpolicy="no-referrer"></iframe>` +
    `</body></html>`
  );
}
