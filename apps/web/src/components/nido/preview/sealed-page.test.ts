import { describe, expect, it } from "vitest";
import { frameSource, sealedPageHolder } from "./sealed-page";

const page = new URL("http://127.0.0.1:5173/v1/nests/nest-1/html-preview?path=a%2Fb.html");

/** The holder parsed, as the browser reads its `srcdoc`. */
function parse(html: string) {
  const document = new DOMParser().parseFromString(html, "text/html");
  return {
    policy: document
      .querySelector('meta[http-equiv="Content-Security-Policy"]')
      ?.getAttribute("content"),
    frame: document.querySelector("iframe"),
    scripts: document.querySelectorAll("script").length,
  };
}

describe("frameSource", () => {
  it("allows the sealed route's exact path, without its query", () => {
    expect(frameSource(page)).toBe("http://127.0.0.1:5173/v1/nests/nest-1/html-preview");
  });

  it("encodes what would end a directive or a policy", () => {
    expect(frameSource(new URL("http://localhost/v1/nests/a;b,c/html-preview"))).toBe(
      "http://localhost/v1/nests/a%3Bb%2Cc/html-preview",
    );
  });
});

describe("sealedPageHolder", () => {
  it("frames only the sealed route, and runs no script of its own", () => {
    const { policy, frame, scripts } = parse(
      sealedPageHolder(page, { title: "a.html", runScripts: true }),
    );
    expect(policy).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; frame-src http://127.0.0.1:5173/v1/nests/nest-1/html-preview",
    );
    expect(scripts).toBe(0);
    expect(frame?.getAttribute("src")).toBe(page.href);
    expect(frame?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame?.getAttribute("title")).toBe("a.html");
  });

  it("lets scripts run only when asked, and never grants Nido's origin or more", () => {
    const sandbox = (runScripts: boolean) =>
      parse(sealedPageHolder(page, { title: "a.html", runScripts })).frame?.getAttribute("sandbox");
    expect(sandbox(true)).toBe("allow-scripts");
    expect(sandbox(false)).toBe("");
  });

  it("keeps a file's name as text", () => {
    const title = `"><script>alert(1)</script>&.html`;
    const { frame, scripts } = parse(sealedPageHolder(page, { title, runScripts: true }));
    expect(frame?.getAttribute("title")).toBe(title);
    expect(scripts).toBe(0);
  });
});
