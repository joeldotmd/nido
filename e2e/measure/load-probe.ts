// What `measure:load` reads from the browser: when parts of the page first show, long tasks and
// React commits from inside the page, and every request with its timing and size from the browser's
// network log.
import type { BrowserContext, CDPSession, Page } from "@playwright/test";

/** The page's own record, kept on `window.__loadProbe`. */
type PageRecord = {
  /** When each named condition first held, in ms from navigation. */
  marks: Record<string, number>;
  /** Conditions added by `watchFor`, as JavaScript expressions. */
  watched: Record<string, string>;
  longTasks: [start: number, duration: number][];
  commits: number;
  /** React commit times in ms since navigation started. */
  commitTimes: number[];
};

declare global {
  interface Window {
    __loadProbe?: PageRecord;
    __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown;
  }
}

/**
 * Runs in the page before any of its scripts. Records long tasks and React commits, and checks
 * every frame for the named parts of the page, keeping the first time each one shows.
 */
export function installProbe() {
  const record: PageRecord = { marks: {}, watched: {}, longTasks: [], commits: 0, commitTimes: [] };
  window.__loadProbe = record;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        record.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
  } catch {
    // A browser without long-task entries records none.
  }
  // React's production build tells a devtools hook about each commit when one is present.
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberRoot() {
      record.commits += 1;
      record.commitTimes.push(performance.now());
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  const outside = '[aria-label="Left panel"], [aria-label="Breadcrumb"]';
  const named: Record<string, () => boolean> = {
    skeleton: () => document.querySelector('[data-slot="skeleton"]') !== null,
    // The activity bar on desktop, or the button that opens the sidebar on a phone.
    shell: () =>
      document.querySelector(
        '[role="tablist"][aria-label="Left panel views"], button[aria-label="Open left panel"]',
      ) !== null,
    explorerRows: () =>
      document.querySelector('nav[aria-label="Explorer"] [role="listitem"]') !== null,
    // Links to items in the main panel.
    contents: () =>
      [...document.querySelectorAll('[role="tabpanel"] a[href*="/n/"]')].some(
        (link) => !link.closest(outside),
      ),
    pageText: () =>
      Boolean(document.querySelector(".nido-page-content .ProseMirror > *")?.textContent),
    // The first frame, after a skeleton showed, with none left.
    skeletonGone: () =>
      record.marks.skeleton !== undefined &&
      document.querySelector('[data-slot="skeleton"]') === null,
  };
  const check = () => {
    const now = performance.now();
    for (const [name, holds] of Object.entries(named)) {
      if (record.marks[name] !== undefined) continue;
      try {
        if (holds()) record.marks[name] = now;
      } catch {
        // Checked again next frame.
      }
    }
    for (const [name, expression] of Object.entries(record.watched)) {
      if (record.marks[name] !== undefined) continue;
      try {
        if (new Function(`return (${expression})`)()) record.marks[name] = now;
      } catch {
        // Checked again next frame.
      }
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

export type ProbeReading = {
  marks: Record<string, number>;
  longTasks: [number, number][];
  commits: number;
  commitTimes: number[];
  /** First contentful paint, in ms from navigation. */
  firstPaint: number | null;
};

export function readProbe(page: Page): Promise<ProbeReading> {
  return page.evaluate(() => {
    const record = window.__loadProbe;
    if (!record) throw new Error("The load probe isn't installed.");
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      marks: record.marks,
      longTasks: record.longTasks,
      commits: record.commits,
      commitTimes: record.commitTimes,
      firstPaint: paint?.startTime ?? null,
    };
  });
}

/** Checks for all marks every `polling` ms. Returns false if `timeout` ms pass first. */
export async function waitForMarks(page: Page, names: string[], timeout = 90_000, polling = 100) {
  try {
    await page.waitForFunction(
      (wanted) => {
        const marks = window.__loadProbe?.marks;
        return marks !== undefined && wanted.every((name) => marks[name] !== undefined);
      },
      names,
      { timeout, polling },
    );
    return true;
  } catch {
    return false;
  }
}

/** Starts checking for `expression`, a JavaScript expression, as mark `name`. */
export async function watchFor(page: Page, name: string, expression: string) {
  await page.evaluate(
    ([mark, condition]) => {
      const record = window.__loadProbe;
      if (!record) throw new Error("The load probe isn't installed.");
      delete record.marks[mark];
      record.watched[mark] = condition;
    },
    [name, expression] as const,
  );
}

/**
 * Clicks the element `target` gives, from inside the page, and returns the click's time in ms from
 * navigation. `target` is a CSS selector, or a JavaScript expression after `js:`.
 */
export function clickIn(page: Page, target: string): Promise<number> {
  return page.evaluate((selector) => {
    const element: unknown = selector.startsWith("js:")
      ? new Function(`return (${selector.slice(3)})`)()
      : document.querySelector(selector);
    if (!(element instanceof HTMLElement))
      throw new Error(`Nothing on the page matches ${selector}.`);
    const time = performance.now();
    element.click();
    return time;
  }, target);
}

export type Request = {
  url: string;
  /** In ms from the log's zero: when it was asked for, its first byte, and its end. */
  start: number;
  firstByte: number | null;
  end: number | null;
  /** Whether the page cancelled it before it finished; `end` is then when it stopped. */
  cancelled: boolean;
  /** Bytes over the network, after any compression; 0 from the browser's cache. */
  bytes: number;
  status: number | null;
};

/** The browser's network log for `page`, through the DevTools protocol. */
export async function logNetwork(context: BrowserContext, page: Page) {
  const session: CDPSession = await context.newCDPSession(page);
  await session.send("Network.enable");
  // Times stay in the protocol's seconds until `take`.
  const requests = new Map<string, Request>();
  // Protocol times are seconds on a clock of their own; `wallOffset` turns them into wall time.
  let documentStart: number | null = null;
  let wallOffset = 0;
  session.on("Network.requestWillBeSent", (event) => {
    wallOffset = event.wallTime - event.timestamp;
    if (documentStart === null && event.type === "Document") documentStart = event.timestamp;
    requests.set(event.requestId, {
      url: event.request.url,
      start: event.timestamp,
      firstByte: null,
      end: null,
      cancelled: false,
      bytes: 0,
      status: null,
    });
  });
  session.on("Network.responseReceived", (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    request.status = event.response.status;
    const timing = event.response.timing;
    if (timing) request.firstByte = timing.requestTime + timing.receiveHeadersEnd / 1000;
  });
  session.on("Network.loadingFinished", (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    request.end = event.timestamp;
    request.bytes = event.encodedDataLength;
  });
  // A request that failed or that the page cancelled, such as a read the app asks for again.
  session.on("Network.loadingFailed", (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    request.end = event.timestamp;
    request.cancelled = event.canceled ?? false;
  });
  return {
    session,
    clear() {
      requests.clear();
      documentStart = null;
    },
    /**
     * The requests so far, timed from the page's own request, or from `sinceMs`, a wall-clock time
     * in ms as `wallClock` gives it.
     */
    take(sinceMs?: number): Request[] {
      const zero = sinceMs === undefined ? (documentStart ?? 0) : sinceMs / 1000 - wallOffset;
      const ms = (time: number | null) => (time === null ? null : Math.round((time - zero) * 1000));
      return [...requests.values()].map((request) => ({
        ...request,
        start: ms(request.start)!,
        firstByte: ms(request.firstByte),
        end: ms(request.end),
      }));
    },
    /** The page's wall-clock time now, in ms. */
    async wallClock(): Promise<number> {
      const { result } = await session.send("Runtime.evaluate", {
        expression: "performance.timeOrigin + performance.now()",
        returnByValue: true,
      });
      if (typeof result.value !== "number") throw new Error("The page gave no time.");
      return result.value;
    },
  };
}

export type NetworkLog = Awaited<ReturnType<typeof logNetwork>>;
