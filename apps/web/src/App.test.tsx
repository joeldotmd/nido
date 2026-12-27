import { compactId } from "@nido/core/addresses";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { apiConnection } from "./api/api-connection";
import { signInState } from "./sign-in/sign-in-state";
import { demoAnswers } from "./demo/demo-answers";
import { FakeEventSource } from "./test/fake-event-source";
import { installedHomeAnswer, server } from "./test/msw-server";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const nestAddress = `/n/Personal-${compactId(demoAnswers.nest.id)}`;

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  vi.unstubAllGlobals();
  FakeEventSource.reset();
  signInState.reset();
  // The connection is shared by the whole page, so each test starts from a reached API.
  apiConnection.report("live");
});

const defaultSnapshot: SettingsSnapshot = {
  status: "ok",
  revision: "a".repeat(64),
  client: null,
  values: DEFAULT_SETTING_VALUES,
  sources: DEFAULT_SETTING_SOURCES,
  issues: [],
};

const darkSnapshot: SettingsSnapshot = {
  ...defaultSnapshot,
  values: { ...DEFAULT_SETTING_VALUES, "appearance.theme": "nido-dark" },
  sources: { ...DEFAULT_SETTING_SOURCES, "appearance.theme": "file" },
};

const rheaSnapshot: SettingsSnapshot = {
  ...defaultSnapshot,
  values: { ...DEFAULT_SETTING_VALUES, "appearance.styleTemplate": "rhea" },
  sources: { ...DEFAULT_SETTING_SOURCES, "appearance.styleTemplate": "file" },
};

const largeSnapshot: SettingsSnapshot = {
  ...defaultSnapshot,
  values: { ...DEFAULT_SETTING_VALUES, "appearance.size": "large" },
  sources: { ...DEFAULT_SETTING_SOURCES, "appearance.size": "file" },
};

// The test server already answers as the demo worker does, so /demo needs no worker here.
const startDemo = () => Promise.resolve();

/** Renders the app at `address`, with the settings stream sending `snapshot`, if any. */
function openAt(address: string, snapshot: SettingsSnapshot | null = defaultSnapshot) {
  window.history.replaceState({}, "", address);
  vi.stubGlobal("EventSource", FakeEventSource);
  render(<App startDemo={startDemo} />);
  if (snapshot) act(() => FakeEventSource.instances[0]?.emit("snapshot", snapshot));
}

async function expectNestTop() {
  expect(await screen.findByRole("heading", { name: "Personal" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Choose Nest, Personal open" })).toBeInTheDocument();
}

describe("App", () => {
  it("opens the first Nest at /", async () => {
    openAt("/");
    await expectNestTop();
    expect(window.location.pathname).toBe(nestAddress);
  });

  it("opens an item from its address and shows it in a tab", async () => {
    openAt(`${nestAddress}/open?path=resources`);
    // Found again each time: the path's page gives way to the item's own as soon as its ID is in.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "resources" })).toBeInTheDocument(),
    );
    // The path form moves to the item's own address.
    await waitFor(() => expect(window.location.pathname).toMatch(/\/d\/resources-[0-9a-f]{32}$/));
    // The name shows at once, from the path; the tab follows once the item is in.
    expect(
      await screen.findByRole("tab", { name: "resources", selected: true }),
    ).toBeInTheDocument();
  });

  it.each([
    ["the Nest's top folder", "", "/items?path=."],
    ["an item by its path", "/open?path=resources", "/items/by-path?path=resources"],
  ])("reads the Nest and %s before the settings arrive", async (_, page, read) => {
    const started: string[] = [];
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      started.push(url.pathname + decodeURIComponent(url.search));
    };
    server.events.on("request:start", record);
    try {
      openAt(`${nestAddress}${page}`, null);
      const nest = `/v1/nests/${demoAnswers.nest.id}`;
      await waitFor(() => expect(started).toEqual(expect.arrayContaining([nest, nest + read])));
      // Only the reads start: nothing draws until the settings answer, so the theme can't flash.
      expect(document.body.textContent).toBe("");
    } finally {
      server.events.removeListener("request:start", record);
    }
  });

  it("says Not found for an address that names nothing", async () => {
    openAt("/somewhere-else");
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
  });

  it("marks a dev build across the top and in the tab's title, with its folder and Home", async () => {
    const homePath = "/home/owner/nido-home";
    const folder = "/home/owner/nido/.worktrees/editor";
    server.use(
      http.get("/v1/home", () =>
        HttpResponse.json({
          ...installedHomeAnswer,
          devBuild: { checkout: folder, homePath },
        }),
      ),
    );
    // index.html's title; the test's page has none.
    document.title = "Nido";
    openAt("/");
    const sentence = await screen.findByText(/^Dev build from/);
    expect(sentence).toHaveTextContent(`Dev build from ${folder}. Using Home at ${homePath}.`);
    expect([...sentence.querySelectorAll("code")].map((code) => code.textContent)).toEqual([
      folder,
      homePath,
    ]);
    expect(document.title).toBe("dev · Nido");
    await expectNestTop();
    // It sits above the page, not inside it.
    expect(sentence.closest("main")).toBeNull();
    cleanup();
    expect(document.title).toBe("Nido");
  });

  it("draws no strip for an installed copy", async () => {
    const homeRequests: string[] = [];
    const recordHome = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === "/v1/home") homeRequests.push(request.url);
    };
    server.events.on("request:start", recordHome);
    const title = document.title;
    try {
      openAt("/");
      await expectNestTop();
      await waitFor(() => expect(homeRequests).toHaveLength(1));
      expect(screen.queryByText(/Dev build from/)).not.toBeInTheDocument();
      expect(document.title).toBe(title);
    } finally {
      server.events.removeListener("request:start", recordHome);
    }
  });

  it("shows the same Nest under /demo, answered by the demo alone", async () => {
    const unanswered: string[] = [];
    const recordUnanswered = ({ request }: { request: Request }) => unanswered.push(request.url);
    server.events.on("request:unhandled", recordUnanswered);
    // The demo has no Home, so it never asks for one, and draws no dev build's strip.
    const homeRequests: string[] = [];
    const recordHome = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === "/v1/home") homeRequests.push(request.url);
    };
    server.events.on("request:start", recordHome);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, "open");
    const webSocket = vi.fn();
    vi.stubGlobal("WebSocket", webSocket);
    try {
      openAt("/demo");
      await expectNestTop();
      expect(window.location.pathname).toBe(`/demo${nestAddress}`);
      expect(unanswered).toEqual([]);
      // The settings stream is the only one open: nothing follows the Nest's changes.
      expect(FakeEventSource.instances.map((source) => source.url)).toEqual([
        "/v1/settings/events?client=web",
      ]);
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(webSocket).not.toHaveBeenCalled();
      expect(homeRequests).toEqual([]);
    } finally {
      server.events.removeListener("request:unhandled", recordUnanswered);
      server.events.removeListener("request:start", recordHome);
      xhrOpen.mockRestore();
    }
  });

  it("says when the demo can't start", async () => {
    window.history.replaceState({}, "", "/demo");
    vi.stubGlobal("EventSource", FakeEventSource);
    render(<App startDemo={() => Promise.reject(new Error("No service workers"))} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to start the demo in this browser.",
    );
  });

  it("says when Nido can't be reached, and loads again once it can", async () => {
    // The dev proxy answers 502 while the API is down.
    server.use(http.get("/v1/nests", () => new HttpResponse(null, { status: 502 })));
    openAt("/");
    // A lost connection is tried twice more first, 1s and then 2s later.
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
      "Unable to connect to the server.",
    );

    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await expectNestTop();
  });

  it("applies the theme from the settings stream", async () => {
    openAt("/", darkSnapshot);
    await expectNestTop();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("keeps the theme from the last visit when the settings can't be reached", async () => {
    openAt("/", darkSnapshot);
    await expectNestTop();
    cleanup();
    FakeEventSource.reset();
    expect(document.documentElement).not.toHaveClass("dark");

    openAt("/", null);
    act(() => FakeEventSource.instances[0]?.fail(0));
    await expectNestTop();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("draws the page in the style template from the settings stream, and changes with it", async () => {
    openAt("/", rheaSnapshot);
    await expectNestTop();
    expect(document.documentElement).toHaveAttribute("data-style-template", "rhea");

    // A choice in Settings comes back on the stream.
    act(() =>
      FakeEventSource.instances[0]?.emit("snapshot", {
        ...defaultSnapshot,
        revision: "b".repeat(64),
      }),
    );
    expect(document.documentElement).not.toHaveAttribute("data-style-template");
  });

  it("keeps the style template from the last visit when the settings can't be reached", async () => {
    openAt("/", rheaSnapshot);
    await expectNestTop();
    cleanup();
    FakeEventSource.reset();
    expect(document.documentElement).not.toHaveAttribute("data-style-template");

    openAt("/", null);
    act(() => FakeEventSource.instances[0]?.fail(0));
    await expectNestTop();
    expect(document.documentElement).toHaveAttribute("data-style-template", "rhea");
  });

  it("draws the page at the size from the settings stream, and changes with it", async () => {
    openAt("/", largeSnapshot);
    await expectNestTop();
    expect(document.documentElement).toHaveAttribute("data-size", "large");

    act(() =>
      FakeEventSource.instances[0]?.emit("snapshot", {
        ...defaultSnapshot,
        revision: "b".repeat(64),
      }),
    );
    expect(document.documentElement).not.toHaveAttribute("data-size");
  });

  it("keeps the size from the last visit when the settings can't be reached", async () => {
    openAt("/", largeSnapshot);
    await expectNestTop();
    cleanup();
    FakeEventSource.reset();
    expect(document.documentElement).not.toHaveAttribute("data-size");

    openAt("/", null);
    act(() => FakeEventSource.instances[0]?.fail(0));
    await expectNestTop();
    expect(document.documentElement).toHaveAttribute("data-size", "large");
  });

  it("says when the settings can't be reached", async () => {
    openAt("/", null);
    act(() => FakeEventSource.instances[0]?.fail(0));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Unable to connect to the server. Using default settings.",
    );
  });
});

describe("Settings window", () => {
  it("opens with Ctrl+, and from the activity bar, and closes", async () => {
    openAt("/");
    await expectNestTop();
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("heading", { name: "General" })).toBeInTheDocument();
  });

  const notSignedIn = http.all("*/v1/*", () =>
    HttpResponse.json({ error: { code: "not-signed-in", message: "" } }, { status: 401 }),
  );

  it("shows the sign-in page alone to a browser that was never signed in", async () => {
    server.use(notSignedIn);
    openAt("/", null);
    expect(await screen.findByRole("heading", { name: "Sign in to Nido" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/Unable to connect/)).not.toBeInTheDocument();
  });

  it("covers an open app once its browser is signed out, and keeps it for after", async () => {
    openAt("/");
    await expectNestTop();
    const heading = screen.getByRole("heading", { name: "Personal" });
    server.use(notSignedIn);
    act(() => FakeEventSource.instances[0]!.fail(2));
    const page = await screen.findByRole("dialog", { name: "Sign in to Nido" });
    expect(heading).toBeInTheDocument();

    server.resetHandlers();
    server.use(http.post("*/v1/sign-in", () => HttpResponse.json({})));
    const streams = FakeEventSource.instances.length;
    fireEvent.change(within(page).getByLabelText("8-character code"), {
      target: { value: "K7QF-2MXW" },
    });
    fireEvent.click(within(page).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(page).not.toBeInTheDocument());
    expect(heading).toBeInTheDocument();
    expect(FakeEventSource.instances.length).toBeGreaterThan(streams);
  });
});
