import type { NewThreadBody } from "@nido/chats/contract";
import { compactId } from "@nido/core/addresses";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetInstallProgress } from "@/api/agent-installs";
import { demoChatThreads } from "@/demo/chats-answers";
import { demoAnswers } from "@/demo/demo-answers";
import { resetDemoChatReplies } from "@/demo/demo-chat-replies";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { firstAgent, recentFolders } from "./NewChat";
import { resetDrafts } from "./use-draft";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const recorded = "~/nido/nests/personal/projects/software-project";

const openTabs = () =>
  within(screen.getByRole("tablist", { name: "Open tabs" }))
    .getAllByRole("tab")
    .map((tab) => tab.textContent);
const box = () => screen.findByRole("textbox", { name: "Message Fake agent" }, firstPage);
const send = () => screen.getByRole("button", { name: "Send" });

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  cleanup();
  resetInstallProgress();
  resetDrafts();
  resetDemoChatReplies();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const notInstalled = {
  state: "not-installed",
  version: null,
  listedVersion: null,
  installedAt: null,
  askedBy: null,
};
const installed = {
  state: "installed",
  version: "0.119.2",
  listedVersion: "0.119.2",
  installedAt: "2026-12-23T14:02:20.000Z",
  askedBy: "screen",
};
const claude = (adapter: object) => ({
  id: "claude-code",
  name: "Claude Agent",
  programName: "Claude Code",
  version: "2.1.0",
  status: "ready",
  adapter,
});
const installEvent = (fields: object) => ({
  agentId: "claude-code",
  startedAt: "2026-12-23T14:02:11.000Z",
  elapsedMs: 0,
  askedBy: "screen",
  ...fields,
});
const installStream = () =>
  waitFor(() => {
    const stream = FakeEventSource.instances.find(({ url }) => url === "/v1/chats/agents/events");
    if (stream === undefined) throw new Error("No install stream yet");
    return stream;
  });

describe("installing an agent", () => {
  it(
    "offers the agents in a card while none is installed, and installs the one picked",
    firstPageTest,
    async () => {
      let adapter: object = notInstalled;
      const asked: unknown[] = [];
      server.use(
        http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [claude(adapter)] })),
        http.post("/v1/chats/agents/:agentId/install", async ({ request, params }) => {
          asked.push([params.agentId, await request.json()]);
          return HttpResponse.json({ adapter: { ...notInstalled, state: "installing" } });
        }),
      );
      renderNido(`${nest}/chats/new`);
      const card = within(
        await screen.findByRole("region", { name: "Available agents" }, firstPage),
      );
      expect(card.getByText("Install an agent to get started.")).toBeInTheDocument();
      const chip = screen.getByRole("button", { name: "Agent and model" });
      expect(chip).toHaveTextContent("Agent");
      fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
        target: { value: "Hello" },
      });
      expect(send()).toBeDisabled();

      const logo = card.getByRole("button", { name: "Claude Agent" });
      expect(logo).toHaveAccessibleDescription("Not installed");
      fireEvent.click(logo);
      expect(card.getByText("Use your existing Claude Code installation.")).toBeInTheDocument();
      fireEvent.click(card.getByRole("button", { name: "Install" }));
      await waitFor(() => expect(asked).toEqual([["claude-code", { fromScreen: true }]]));
      expect(card.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

      const stream = await installStream();
      stream.emit(
        "install",
        installEvent({
          type: "install-step",
          elapsedMs: 3_000,
          step: { kind: "downloading", version: "0.119.2", bytes: 42_300_000 },
        }),
      );
      expect(await card.findByText("Downloading 42 MB…")).toBeInTheDocument();
      expect(card.getByText("Version 0.119.2")).toBeInTheDocument();
      expect(card.getByText(/^Installing · \d+s$/)).toBeInTheDocument();

      adapter = installed;
      stream.emit(
        "install",
        installEvent({
          type: "install-ended",
          elapsedMs: 9_000,
          end: { kind: "installed", version: "0.119.2" },
        }),
      );
      expect(await card.findByText("Claude Agent is ready.")).toBeInTheDocument();
      await waitFor(() => expect(chip).toHaveTextContent("Claude Agent"));
      // The message typed meanwhile stays, and Send turns on.
      expect(screen.getByRole("textbox", { name: "Message Claude Agent" })).toHaveValue("Hello");
      expect(send()).toBeEnabled();
    },
  );

  it(
    "ends the step it showed when the server says the agent is already installed",
    firstPageTest,
    async () => {
      server.use(
        http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [claude(notInstalled)] })),
        http.post("/v1/chats/agents/:agentId/install", () =>
          HttpResponse.json({ adapter: installed }),
        ),
      );
      renderNido(`${nest}/chats/new`);
      const card = within(
        await screen.findByRole("region", { name: "Available agents" }, firstPage),
      );
      fireEvent.click(card.getByRole("button", { name: "Claude Agent" }));
      fireEvent.click(card.getByRole("button", { name: "Install" }));
      expect(card.getByText("Finding the latest version…")).toBeInTheDocument();
      await waitFor(() => expect(card.queryByText("Finding the latest version…")).toBeNull());
    },
  );

  it(
    "ends the step it showed when the install ended before downloading and its end never came",
    firstPageTest,
    async () => {
      server.use(
        http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [claude(notInstalled)] })),
        http.post("/v1/chats/agents/:agentId/install", () =>
          HttpResponse.json({ adapter: notInstalled }),
        ),
      );
      renderNido(`${nest}/chats/new`);
      const card = within(
        await screen.findByRole("region", { name: "Available agents" }, firstPage),
      );
      fireEvent.click(card.getByRole("button", { name: "Claude Agent" }));
      fireEvent.click(card.getByRole("button", { name: "Install" }));
      await waitFor(() => expect(card.queryByText("Finding the latest version…")).toBeNull());
      expect(card.getByRole("button", { name: "Install" })).toBeInTheDocument();
      expect(card.queryByRole("button", { name: "Cancel" })).toBeNull();
    },
  );

  it("shows a failure's reason, with Try again", firstPageTest, async () => {
    server.use(
      http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [claude(notInstalled)] })),
      http.post("/v1/chats/agents/:agentId/install", () =>
        HttpResponse.json({ adapter: { ...notInstalled, state: "installing" } }),
      ),
    );
    renderNido(`${nest}/chats/new`);
    const card = within(await screen.findByRole("region", { name: "Available agents" }, firstPage));
    fireEvent.click(card.getByRole("button", { name: "Claude Agent" }));
    fireEvent.click(card.getByRole("button", { name: "Install" }));
    const stream = await installStream();
    stream.emit(
      "install",
      installEvent({ type: "install-ended", end: { kind: "failed", reason: "unreachable" } }),
    );
    expect(await card.findByRole("status")).toHaveTextContent(
      "Unable to install: the download server isn't responding",
    );
    // The status under the name, not the logo's description.
    expect(
      card.getByText("Not installed", { ignore: "script, style, [hidden]" }),
    ).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("says when another agent installed one", firstPageTest, async () => {
    server.use(
      http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [claude(notInstalled)] })),
    );
    renderNido(`${nest}/chats/new`);
    await screen.findByRole("region", { name: "Available agents" }, firstPage);
    const stream = await installStream();
    stream.emit(
      "install",
      installEvent({
        type: "install-ended",
        askedBy: "agent",
        end: { kind: "installed", version: "0.119.2" },
      }),
    );
    expect(
      await screen.findByText("Claude Agent was installed by another agent."),
    ).toBeInTheDocument();
  });

  it("says so in a window that hasn't loaded the agents", firstPageTest, async () => {
    const listed = vi.fn();
    server.use(
      http.get("/v1/chats/agents", () => {
        listed();
        return HttpResponse.json({ agents: [claude(notInstalled)] });
      }),
    );
    renderNido(`${nest}/open?path=resources`);
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    const stream = await installStream();
    expect(listed).not.toHaveBeenCalled();
    stream.emit(
      "install",
      installEvent({
        type: "install-ended",
        askedBy: "agent",
        end: { kind: "installed", version: "0.119.2" },
      }),
    );
    expect(
      await screen.findByText("Claude Agent was installed by another agent."),
    ).toBeInTheDocument();
  });
});

describe("a new chat", () => {
  it(
    "opens from the Chats list in a new tab, in the Explorer's folder",
    firstPageTest,
    async () => {
      const router = renderNido(`${nest}/open?path=resources`);
      await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
      await waitFor(() => expect(openTabs()).toEqual(["resources"]));
      fireEvent.click(
        within(screen.getByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
          name: "Chats",
        }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "New chat" }));

      await waitFor(() => expect(router.state.location.pathname).toBe(`${nest}/chats/new`));
      expect(router.state.location.search).toEqual({ in: "resources" });
      await waitFor(() => expect(openTabs()).toEqual(["resources", "New chat"]));
      expect(
        screen.getByRole("heading", { level: 1, name: "What are we working on?" }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole("button", { name: "Folder: ~/nido/nests/personal/resources" }),
      ).toHaveTextContent("resources");
      expect(screen.getByRole("button", { name: "Agent and model" })).toHaveTextContent(
        "Fake agent",
      );
      expect(await box()).toBeInTheDocument();
    },
  );

  it("keeps Send off until the Explorer's folder is known", firstPageTest, async () => {
    let answer = () => {};
    const checked = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post("/v1/nests/:nestId/chats/folders", async () => {
        await checked;
        return HttpResponse.json({ folder: "~/nido/nests/personal/resources" });
      }),
    );
    renderNido(`${nest}/chats/new?in=resources`);
    fireEvent.change(await box(), { target: { value: "Hello" } });
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeInTheDocument();
    expect(send()).toBeDisabled();

    answer();
    expect(
      await screen.findByRole("button", { name: "Folder: ~/nido/nests/personal/resources" }),
    ).toBeInTheDocument();
    expect(send()).toBeEnabled();
  });

  it(
    "makes the chat on Send, titled by its first line, and the tab becomes the chat's",
    firstPageTest,
    async () => {
      const router = renderNido(`${nest}/chats/new`);
      expect(await screen.findByRole("button", { name: `Folder: ${recorded}` })).toHaveTextContent(
        "software-project",
      );
      fireEvent.change(await box(), { target: { value: "Fix the checkout\nIt double-charges." } });
      fireEvent.click(send());

      await waitFor(() =>
        expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/chats/CONV-`)),
      );
      await waitFor(() => expect(openTabs()).toEqual(["Fix the checkout"]));
      // The chat took the New chat page's place, so Back doesn't lead to it.
      expect(router.history.length).toBe(1);
      expect(localStorage.getItem(`nido.chatDraft.${demoAnswers.nest.id}:new`)).toBeNull();
      await act(() => router.navigate({ to: `${nest}/chats/new` }));
      expect(await box()).toHaveValue("");
    },
  );

  it(
    "with no folder yet, reads Choose folder and keeps Send off until one is chosen",
    firstPageTest,
    async () => {
      server.use(
        http.get("/v1/nests/:nestId/chats/threads", () => HttpResponse.json({ threads: [] })),
      );
      renderNido(`${nest}/chats/new`);
      fireEvent.change(await box(), { target: { value: "Hello" } });
      expect(send()).toBeDisabled();
      fireEvent.keyDown(await box(), { key: "Enter" });

      const chip = screen.getByRole("button", { name: "Choose folder" });
      fireEvent.click(chip);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Choose folder" }));
      fireEvent.change(dialog.getByRole("textbox", { name: "Path" }), {
        target: { value: "code" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "Choose" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("There's no folder at that path.");

      fireEvent.change(dialog.getByRole("textbox", { name: "Path" }), {
        target: { value: "~/code/shop-web" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "Choose" }));
      expect(
        await screen.findByRole("button", { name: "Folder: ~/code/shop-web" }),
      ).toHaveTextContent("shop-web");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(send()).toBeEnabled();
      // The box is next, so typing goes on there.
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "Message Fake agent" })).toHaveFocus(),
      );
    },
  );

  it(
    "keeps the folder and draft when you switch tabs and return to New chat",
    firstPageTest,
    async () => {
      const router = renderNido(`${nest}/open?path=resources`);
      await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
      await waitFor(() => expect(openTabs()).toEqual(["resources"]));
      fireEvent.click(
        within(screen.getByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
          name: "Chats",
        }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Folder: ~/nido/nests/personal/resources" }),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Choose folder" }));
      fireEvent.change(dialog.getByRole("textbox", { name: "Path" }), {
        target: { value: "~/code/shop-web" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "Choose" }));
      await screen.findByRole("button", { name: "Folder: ~/code/shop-web" });

      const tab = (name: string) =>
        within(screen.getByRole("tablist", { name: "Open tabs" })).getByRole("tab", { name });
      fireEvent.change(await box(), { target: { value: "Fix the checkout" } });
      fireEvent.click(tab("resources"));
      await waitFor(() => expect(router.state.location.pathname).not.toBe(`${nest}/chats/new`));
      fireEvent.click(tab("New chat"));
      expect(
        await screen.findByRole("button", { name: "Folder: ~/code/shop-web" }),
      ).toBeInTheDocument();
      expect(await box()).toHaveValue("Fix the checkout");
    },
  );

  it("reuses the key on retry unless the folder or agent changes", firstPageTest, async () => {
    const agent = (id: string, name: string) => ({ ...claude(installed), id, name });
    const asked: { key: string; folder: string; agent: string }[] = [];
    server.use(
      http.get("/v1/chats/agents", () =>
        HttpResponse.json({ agents: [agent("fake", "Fake agent"), agent("other", "Other")] }),
      ),
      http.post("/v1/nests/:nestId/chats/threads", async ({ request }) => {
        const { message, folder, choice } = (await request.json()) as NewThreadBody;
        asked.push({ key: message.key, folder, agent: choice.agent });
        return HttpResponse.json({ error: { code: "internal-error" } }, { status: 500 });
      }),
    );
    const router = renderNido(`${nest}/chats/new?folder=~/code/a&agent=fake`);
    const sendTo = async (folder: string, to: string, times: number) => {
      await act(() => router.navigate({ to: `${nest}/chats/new`, search: { folder, agent: to } }));
      await screen.findByRole("button", { name: `Folder: ${folder}` }, firstPage);
      fireEvent.change(screen.getByRole("textbox", { name: /^Message/ }), {
        target: { value: "Say pong" },
      });
      await waitFor(() => expect(send()).toBeEnabled());
      fireEvent.click(send());
      await waitFor(() => expect(asked).toHaveLength(times));
    };
    await sendTo("~/code/a", "fake", 1);
    await sendTo("~/code/a", "fake", 2);
    await sendTo("~/code/b", "fake", 3);
    await sendTo("~/code/b", "other", 4);
    expect(asked.map(({ folder, agent }) => [folder, agent])).toEqual([
      ["~/code/a", "fake"],
      ["~/code/a", "fake"],
      ["~/code/b", "fake"],
      ["~/code/b", "other"],
    ]);
    const [first, again, folder, other] = asked.map(({ key }) => key);
    expect(again).toBe(first!);
    expect(new Set([first, folder, other]).size).toBe(3);
  });
});

describe("recentFolders and firstAgent", () => {
  const [newest = demoChatThreads.threads[0]!] = demoChatThreads.threads;
  const thread = (folder: string, createdAt: string, agent = "fake") => ({
    ...newest,
    folder,
    createdAt,
    next: { ...newest.next, agent },
  });

  it("lists each folder once, the newest chat's first, at most five", () => {
    const threads = [
      thread("~/a", "2026-01-01T00:00:00.000Z"),
      thread("~/b", "2026-01-03T00:00:00.000Z"),
      thread("~/a", "2026-01-04T00:00:00.000Z"),
      ...["~/c", "~/d", "~/e", "~/f"].map((folder, index) =>
        thread(folder, `2026-01-0${index + 5}T00:00:00.000Z`),
      ),
    ];
    expect(recentFolders(threads)).toEqual(["~/f", "~/e", "~/d", "~/c", "~/a"]);
    expect(recentFolders([])).toEqual([]);
  });

  it("takes the newest chat's agent when it's ready, else the first ready one", () => {
    const adapter = {
      state: "installed" as const,
      version: "1.0.0",
      listedVersion: "1.0.0",
      installedAt: null,
      askedBy: null,
    };
    const agents = [
      {
        id: "old",
        name: "Old",
        programName: "Old",
        version: "0.1.0",
        status: "too-old" as const,
        adapter,
      },
      {
        id: "one",
        name: "One",
        programName: "One",
        version: "1.0.0",
        status: "ready" as const,
        adapter,
      },
      {
        id: "two",
        name: "Two",
        programName: "Two",
        version: "1.0.0",
        status: "ready" as const,
        adapter,
      },
    ];
    const at = (agent: string) => [thread("~/a", "2026-01-01T00:00:00.000Z", agent)];
    expect(firstAgent(agents, at("two"))).toBe("two");
    expect(firstAgent(agents, at("old"))).toBe("one");
    expect(firstAgent(agents, [])).toBe("one");
    expect(firstAgent(agents.slice(0, 1), [])).toBeNull();
  });
});
