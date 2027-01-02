import { compactId } from "@nido/core/addresses";
import type { ChatsHost } from "@nido/chats/client";
import type { Attachment } from "@nido/chats/contract";
import { MessageBox } from "@nido/chats/screens";
import { toast } from "@nido/ui";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";
import { demoAnswers } from "@/demo/demo-answers";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { firstPage, renderNido } from "@/test/render-nido";
import { resetKeptChats } from "./kept-chats";
import { type FirstPage, pdfFirstPage } from "./pdf-first-page";
import { useBoxFiles } from "./use-box-files";
import { resetDrafts, useDraft } from "./use-draft";
import { resetOutboxes } from "./use-outbox";
import { resetUndos } from "./use-waiting";

vi.mock("./pdf-first-page", () => ({ pdfFirstPage: vi.fn(async () => null) }));

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const chatId = "CONV-000000000000000000000001";
const recorded = chatsAnswers.chats[chatId];

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  resetDrafts();
  resetUndos();
  resetOutboxes();
  resetKeptChats();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const uploadId = (place: number) => `00000000-0000-4000-8000-00000000000${place}`;

/** Records file names and sent messages. When uploads are held, each `release` answers the next one in order. */
function routes({ held = false } = {}) {
  const names: string[] = [];
  const messages: unknown[] = [];
  const discarded: unknown[] = [];
  const waiting: (() => void)[] = [];
  server.use(
    http.delete("/v1/nests/:nestId/chats/attachments/:uploadId", ({ params }) => {
      discarded.push(params.uploadId);
      return HttpResponse.json({ removed: true });
    }),
    http.post("/v1/nests/:nestId/chats/attachments", async ({ request }) => {
      const name = new URL(request.url).searchParams.get("name") ?? "";
      names.push(name);
      const place = names.length;
      if (held) await new Promise<void>((resolve) => waiting.push(resolve));
      if (name.startsWith("refused")) {
        return HttpResponse.json({ error: { code: "internal-error" } }, { status: 500 });
      }
      if (name.startsWith("lost")) return HttpResponse.error();
      const kind = name.endsWith(".png") ? "png" : name.endsWith(".pdf") ? "pdf" : "file";
      const answer: Attachment = { id: uploadId(place), name, kind, size: 3 };
      return HttpResponse.json(answer);
    }),
    http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
      const body: unknown = await request.json();
      messages.push(body);
      const key = typeof body === "object" && body && "key" in body ? body.key : "";
      return HttpResponse.json({ key, turnId: uploadId(9), queued: false });
    }),
  );
  return { names, messages, discarded, release: () => waiting.shift()?.() };
}

async function openChat(timeline: object = recorded.timeline) {
  server.use(
    http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () => HttpResponse.json(timeline)),
  );
  const router = renderNido(`${nest}/chats/${chatId}`);
  const box = await screen.findByRole("textbox", { name: /^Message / }, firstPage);
  return { box, router };
}

const named = (name: string, type = "") => new File(["abc"], name, { type });
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByTestId("attach-files"), { target: { files } });
const send = () => screen.getByRole("button", { name: "Send" });
const squares = () =>
  screen
    .queryAllByRole("button", { name: /^Remove / })
    .map((button) => button.getAttribute("aria-label")?.slice("Remove ".length));
const alerts = () => screen.queryAllByRole("alert").map((line) => line.textContent);
/** The error descriptions screen readers can read on each file's square. */
const problems = () =>
  screen
    .queryAllByRole("group")
    .map((square) => square.getAttribute("aria-description"))
    .filter((words) => words !== null);

describe("files in the message box", () => {
  it("disables Send during uploads, then sends files without text", async () => {
    const { messages, release } = routes({ held: true });
    const { box } = await openChat();
    pick(named("sketch.png", "image/png"), named("sales.csv"));
    expect(squares()).toEqual(["sketch.png", "sales.csv"]);
    expect(send()).toBeDisabled();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      release();
      expect(send()).toBeEnabled();
    });
    expect(messages).toEqual([]);
    fireEvent.click(send());
    await waitFor(() => expect(squares()).toEqual([]));
    expect(messages).toEqual([
      { key: expect.any(String), text: "", files: [uploadId(1), uploadId(2)] },
    ]);
  });

  it("keeps the files and text in the box when the connection drops", async () => {
    const { messages } = routes();
    const { box } = await openChat();
    pick(named("sales.csv"));
    fireEvent.change(box, { target: { value: "Read it" } });
    await waitFor(() => expect(send()).toBeEnabled());
    server.use(
      http.post(
        "/v1/nests/:nestId/chats/threads/:id/messages",
        async ({ request }) => {
          messages.push(await request.json());
          return HttpResponse.error();
        },
        { once: true },
      ),
    );
    fireEvent.click(send());
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(squares()).toEqual(["sales.csv"]);
    expect(box).toHaveValue("Read it");
    expect(screen.queryByRole("group", { name: /^Waiting message/ })).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(squares()).toEqual([]));
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual(messages[0]);
  });

  it("lets you tap Send during dictation but requires words if all files failed", async () => {
    const host = {} as ChatsHost;
    const { result } = renderHook(() => useBoxFiles(host, useDraft(chatId), { current: null }));
    const large = Object.defineProperty(named("large.zip"), "size", { value: 20 * 1_048_576 + 1 });
    act(() => result.current.box.leading.props.onFiles([large]));
    const { box, canSend } = result.current;
    for (const { said, sends } of [
      { said: "", sends: 0 },
      { said: "Read my notes", sends: 1 },
    ]) {
      const onSend = vi.fn(async () => {});
      const { unmount } = render(
        <MessageBox
          {...box}
          canSend={canSend}
          text=""
          placeholder="Message"
          working={false}
          onTextChange={() => {}}
          onStop={() => {}}
          onSend={onSend}
          dictation={{
            state: { phase: "listening", text: said, tail: "", late: false, problem: null },
            install: null,
            models: null,
            level: () => 0,
            start: () => {},
            finish: async () => said,
            discard: () => {},
          }}
        />,
      );
      expect(send()).toBeEnabled();
      fireEvent.click(send());
      await act(async () => {});
      expect(onSend).toHaveBeenCalledTimes(sends);
      unmount();
    }
  });

  it("explains why each file failed and sends the rest", async () => {
    const { names, messages } = routes();
    const { box } = await openChat();
    const large = named("large.zip");
    Object.defineProperty(large, "size", { value: 20 * 1_048_576 + 1 });
    pick(large, named("refused.csv"), named("lost.csv"), named("fine.csv"));
    await waitFor(() =>
      expect(problems()).toEqual([
        "large.zip is larger than 20 MB.",
        "refused.csv failed to upload.",
        "lost.csv failed to upload.",
      ]),
    );
    expect(names).not.toContain("large.zip");
    fireEvent.change(box, { target: { value: "Read it" } });
    await waitFor(() => expect(send()).toBeEnabled());
    fireEvent.click(send());
    await waitFor(() => expect(squares()).toEqual([]));
    expect(messages).toMatchObject([{ text: "Read it", files: [uploadId(names.length)] }]);
  });

  it("announces each group of file errors once to screen readers", async () => {
    routes();
    await openChat();
    const large = (name: string) =>
      Object.defineProperty(named(name), "size", { value: 20 * 1_048_576 + 1 });
    pick(...Array.from({ length: 15 }, (_, place) => large(`${place}.mov`)));
    expect(alerts()).toEqual(["15 files are larger than 20 MB."]);
    expect(screen.getByRole("alert")).toHaveClass("sr-only");
    pick(named("refused.csv"));
    await waitFor(() => expect(alerts()).toEqual(["refused.csv failed to upload."]));
    // Each square keeps its own reason.
    expect(screen.getByRole("group", { name: /^3\.mov/ })).toHaveAccessibleDescription(
      "3.mov is larger than 20 MB.",
    );
    // Removing either file should clear the alert without announcing the other file again.
    pick(...["a.mov", "b.mov"].map(large));
    expect(alerts()).toEqual(["2 files are larger than 20 MB."]);
    fireEvent.click(screen.getByRole("button", { name: "Remove a.mov" }));
    expect(alerts()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove b.mov" }));
    pick(named("refused-again.csv"));
    await waitFor(() => expect(alerts()).toEqual(["refused-again.csv failed to upload."]));
    // Removing another file or reopening the chat shouldn't repeat the alert.
    fireEvent.click(screen.getByRole("button", { name: "Remove 3.mov" }));
    expect(alerts()).toEqual(["refused-again.csv failed to upload."]);
    cleanup();
    await openChat();
    expect(problems()).toHaveLength(16);
    expect(alerts()).toEqual([]);
  });

  it("marks missing uploads and sends the rest on the next click", async () => {
    const { messages } = routes();
    await openChat();
    pick(named("old.png", "image/png"), named("new.csv"));
    await waitFor(() => expect(send()).toBeEnabled());
    server.use(
      http.post(
        "/v1/nests/:nestId/chats/threads/:id/messages",
        () =>
          HttpResponse.json(
            {
              error: {
                code: "attachment-not-found",
                message: "File not found.",
                attachments: [uploadId(1)],
              },
            },
            { status: 404 },
          ),
        { once: true },
      ),
    );
    fireEvent.click(send());
    await waitFor(() => expect(problems()).toEqual(["old.png not found."]));
    expect(squares()).toEqual(["old.png", "new.csv"]);
    await waitFor(() => {
      fireEvent.click(send());
      expect(messages).toHaveLength(1);
    });
    expect(messages).toMatchObject([{ files: [uploadId(2)] }]);
    await waitFor(() => expect(squares()).toEqual([]));
  });

  it("releases previews of failed files on send and others when the message leaves the queue", async () => {
    const made: string[] = [];
    const released: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      made.push(`blob:${made.length + 1}`);
      return made.at(-1)!;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void released.push(url));
    routes();
    let key = "";
    let waits = true;
    const thread = () => ({
      ...recorded.head.thread,
      state: "running",
      waiting: waits
        ? [
            {
              key,
              turnId: "00000000-0000-7000-8000-0000000000e1",
              text: "",
              cut: false,
              files: [{ name: "fine.png", kind: "png" }],
            },
          ]
        : [],
    });
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        ({ key } = (await request.json()) as { key: string });
        return HttpResponse.json({ key, turnId: uploadId(9), queued: true });
      }),
    );
    await openChat();
    pick(named("refused.png", "image/png"), named("fine.png", "image/png"));
    await waitFor(() => expect(send()).toBeEnabled());
    fireEvent.click(send());
    await waitFor(() => expect(squares()).toEqual([]));
    expect(released).toEqual(["blob:1"]);
    let seq = recorded.timeline.seq;
    const showHead = () =>
      act(() => {
        const source = FakeEventSource.instances.findLast(({ url }) =>
          url.includes("/chats/events"),
        );
        source?.emit("chats", { thread: chatId, seq: ++seq, type: "thread", head: thread() });
      });
    showHead();
    const bubble = await screen.findByRole("group", { name: "Waiting message, fine.png" });
    expect(bubble.querySelector("img")).toHaveAttribute("src", "blob:2");
    waits = false;
    showHead();
    await waitFor(() => expect(released).toEqual(["blob:1", "blob:2"]));
  });

  it("reports a dropped folder as a failed upload", async () => {
    const { names } = routes();
    await openChat();
    const folder = named("Photos");
    folder.slice = () => {
      throw new DOMException("A folder can't be read.", "NotFoundError");
    };
    pick(folder);
    await waitFor(() => expect(problems()).toEqual(["Photos failed to upload."]));
    expect(names).toEqual([]);
  });

  it("disables Send when the only file fails and clears the error when removed", async () => {
    routes();
    await openChat();
    pick(named("refused.csv"));
    await waitFor(() => expect(problems()).toHaveLength(1));
    expect(send()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove refused.csv" }));
    expect(squares()).toEqual([]);
    expect(problems()).toEqual([]);
  });

  it("keeps the first ten files and shows the file limit in a toast", async () => {
    routes();
    await openChat();
    pick(...Array.from({ length: 12 }, (_, place) => named(`file-${place + 1}.txt`)));
    expect(squares()).toHaveLength(10);
    expect(
      await screen.findByText("You can only send up to 10 files in one message."),
    ).toBeVisible();
    expect(problems()).toEqual([]);
  });

  it("shows the toast again and preserves a restored draft with more than ten files", async () => {
    const { messages } = routes();
    const files = Array.from({ length: 11 }, (_, place) => ({
      id: `00000000-0000-4000-8000-0000000001${place + 10}`,
      name: `file-${place + 1}.txt`,
      kind: "file",
      size: 3,
    }));
    const draft = { text: "Read these", files, tried: null };
    localStorage.setItem(`nido.chatDraft.${chatId}`, JSON.stringify(draft));
    const { box } = await openChat();
    expect(squares()).toHaveLength(11);
    const limit = "You can only send up to 10 files in one message.";
    expect(await screen.findByText(limit)).toBeVisible();
    // Dismiss the toast so we know each attempt shows a new one.
    for (const press of [
      () => fireEvent.click(send()),
      () => fireEvent.keyDown(box, { key: "Enter" }),
    ]) {
      act(() => toast.close());
      await waitFor(() => expect(screen.queryByText(limit)).toBeNull());
      expect(send()).toBeEnabled();
      press();
      expect(await screen.findByText(limit)).toBeVisible();
    }
    expect(squares()).toHaveLength(11);
    expect(box).toHaveValue("Read these");
    expect(messages).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Remove file-1.txt" }));
    fireEvent.click(send());
    await waitFor(() => expect(messages).toHaveLength(1));
    expect(messages).toMatchObject([
      { text: "Read these", files: files.slice(1).map(({ id }) => id) },
    ]);
  });

  it("lifts toasts above the message box while the chat is open", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.matches('[data-slot="toast-viewport"]')) return new DOMRect(600, 700, 384, 0);
      if (this.querySelector(":scope [data-message-box]")) return new DOMRect(300, 568, 700, 200);
      return new DOMRect();
    });
    const clearance = () => document.documentElement.style.getPropertyValue("--toast-clearance");
    vi.stubGlobal("innerHeight", 768);
    await openChat();
    // The toast already sits 16px from the bottom. Allow 200px for the box and an 8px gap.
    expect(clearance()).toBe("192px");
    cleanup();
    expect(clearance()).toBe("");
  });

  it("cancels the upload when a file is removed", async () => {
    const { names, release } = routes({ held: true });
    await openChat();
    pick(named("first.txt"), named("second.txt"));
    await waitFor(() => expect(names).toEqual(["first.txt"]));
    fireEvent.click(screen.getByRole("button", { name: "Remove first.txt" }));
    // The next upload starts before the first request gets a response.
    await waitFor(() => expect(names).toEqual(["first.txt", "second.txt"]));
    release();
    release();
    await waitFor(() => expect(send()).toBeEnabled());
    expect(squares()).toEqual(["second.txt"]);
  });

  it("deletes the upload when an uploaded file is removed, and only then", async () => {
    const { discarded, messages } = routes();
    await openChat();
    pick(named("first.txt"), named("second.txt"));
    await waitFor(() => expect(send()).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Remove first.txt" }));
    await waitFor(() => expect(discarded).toEqual([uploadId(1)]));
    fireEvent.click(send());
    await waitFor(() => expect(squares()).toEqual([]));
    expect(messages).toMatchObject([{ files: [uploadId(2)] }]);
    expect(discarded).toEqual([uploadId(1)]);
  });

  it("deletes uploads that leave the draft, but not one in a message being sent", async () => {
    const deleted: string[] = [];
    let place = 0;
    let uploaded = Promise.resolve();
    const unused = () => Promise.reject(new Error("Not used"));
    const host: ChatsHost = {
      get: unused,
      post: unused,
      patch: unused,
      postBytes: async (_path, _bytes, guard) => {
        const answer = { id: uploadId(++place), name: "a.txt", kind: "file", size: 3 };
        await uploaded;
        if (guard(answer)) return answer;
        throw new Error("Not an upload.");
      },
      delete: async (path, guard) => {
        deleted.push(path);
        const answer = { removed: true };
        if (guard(answer)) return answer;
        throw new Error("Not a removal.");
      },
      follow: () => ({ close() {} }),
      fileUrl: (path) => path,
      pdfPicture: async () => null,
      openFile: () => {},
      itemAddress: () => "",
    };
    const { result } = renderHook(() => useDraft("cleared"));
    const attached = async () => {
      act(() => void result.current.attach(host, [named("a.txt")]));
      await waitFor(() => expect(result.current.files[0]?.upload).toBeTruthy());
    };
    await attached();
    act(() => result.current.clear(host));
    expect(deleted).toEqual([`/chats/attachments/${uploadId(1)}`]);

    await attached();
    const answer = Promise.withResolvers<object>();
    let sent: Promise<unknown> | undefined;
    act(() => void (sent = result.current.send(() => answer.promise)));
    act(() => result.current.removeFile(host, result.current.files[0]!.key));
    answer.resolve({ queued: true });
    await act(async () => void (await sent));
    expect(deleted).toHaveLength(1);

    // If the message fails, nothing needs the removed file.
    await attached();
    const refused = Promise.withResolvers<object>();
    act(() => void (sent = result.current.send(() => refused.promise).catch(() => {})));
    act(() => result.current.removeFile(host, result.current.files[0]!.key));
    expect(deleted).toHaveLength(1);
    refused.reject(new Error("Refused"));
    await act(async () => void (await sent));
    expect(deleted.slice(1)).toEqual([`/chats/attachments/${uploadId(3)}`]);

    // The upload finishes just as it's canceled.
    const finished = Promise.withResolvers<void>();
    uploaded = finished.promise;
    act(() => void result.current.attach(host, [named("a.txt")]));
    await waitFor(() => expect(place).toBe(4));
    act(() => result.current.removeFile(host, result.current.files[0]!.key));
    finished.resolve();
    await waitFor(() => expect(deleted.slice(2)).toEqual([`/chats/attachments/${uploadId(4)}`]));
  });

  it("shows the first page when ready or the file icon if the PDF preview fails", async () => {
    const { messages } = routes();
    const drawn = Promise.withResolvers<FirstPage | null>();
    vi.mocked(pdfFirstPage).mockReturnValueOnce(drawn.promise);
    await openChat();
    pick(named("report.pdf", "application/pdf"), named("locked.pdf", "application/pdf"));
    const square = (name: RegExp) => screen.getByRole("group", { name });
    const placeholder = (name: RegExp) => square(name).querySelector('[data-slot="skeleton"]');
    // Send doesn't wait for the picture.
    await waitFor(() => expect(send()).toBeEnabled());
    expect(placeholder(/^report/)).not.toBeNull();
    await waitFor(() => expect(placeholder(/^locked/)).toBeNull());
    expect(square(/^locked/).querySelector("img")).toBeNull();
    drawn.resolve({ url: "blob:page", dimensions: { width: 842, height: 595 } });
    await waitFor(() =>
      expect(square(/^report/).querySelector("img")).toHaveAttribute("src", "blob:page"),
    );
    expect(square(/^report/)).toHaveTextContent("PDF");
    // Only the PDF with a finished preview has a page size to send.
    fireEvent.click(send());
    await waitFor(() =>
      expect(messages).toMatchObject([
        { pageSizes: [{ id: uploadId(1), width: 842, height: 595 }] },
      ]),
    );
  });

  it("attaches pasted images but lets copied cells paste as text", async () => {
    routes();
    const { box } = await openChat();
    const image = named("image.png", "image/png");
    const paste = (types: string[]) =>
      fireEvent.paste(box, { clipboardData: { types, files: [image], getData: () => "" } });
    expect(paste(["text/plain", "text/html", "Files"])).toBe(true);
    expect(squares()).toEqual([]);
    expect(paste(["text/html", "Files"])).toBe(false);
    expect(squares()).toEqual(["image.png"]);
  });

  it("highlights the box during a file drag and attaches files dropped on the chat", async () => {
    routes();
    const { box } = await openChat();
    const reply = await screen.findByText("pong");
    const frame = box.parentElement;
    const files = { dataTransfer: { types: ["Files"], files: [named("notes.md")] } };
    fireEvent.dragEnter(reply, { dataTransfer: { types: ["text/plain"], files: [] } });
    expect(frame).not.toHaveClass("ring-(length:--focus-ring-width)");
    fireEvent.dragEnter(reply, files);
    expect(frame).toHaveClass("ring-(length:--focus-ring-width)");
    fireEvent.dragLeave(reply, files);
    expect(frame).not.toHaveClass("ring-(length:--focus-ring-width)");
    fireEvent.dragEnter(reply, files);
    expect(fireEvent.drop(reply, files)).toBe(false);
    expect(frame).not.toHaveClass("ring-(length:--focus-ring-width)");
    expect(squares()).toEqual(["notes.md"]);
  });

  it("restores only successful uploads after a reload", async () => {
    const { names, messages } = routes();
    await openChat();
    pick(named("sales.csv"), named("refused.csv"));
    await waitFor(() => expect(problems()).toHaveLength(1));
    cleanup();
    resetDrafts();
    await openChat();
    expect(squares()).toEqual(["sales.csv"]);
    expect(names).toHaveLength(2);
    fireEvent.click(send());
    await waitFor(() => expect(messages).toMatchObject([{ text: "", files: [uploadId(1)] }]));
  });

  it("keeps uploading when another window edits the draft", async () => {
    const { release } = routes({ held: true });
    const { box } = await openChat();
    pick(named("sales.csv"));
    const key = `nido.chatDraft.${chatId}`;
    localStorage.setItem(key, JSON.stringify({ text: "From there", tried: null }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
    expect(box).toHaveValue("From there");
    expect(squares()).toEqual(["sales.csv"]);
    await waitFor(() => {
      release();
      expect(send()).toBeEnabled();
    });
  });

  it("reuses the key after a failed send unless the files change", async () => {
    routes();
    const sent: { key: string; files?: string[] }[] = [];
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        sent.push((await request.json()) as { key: string; files?: string[] });
        return HttpResponse.json(
          { error: { code: "thread-not-found", message: "Chat not found." } },
          { status: 404 },
        );
      }),
    );
    await openChat();
    pick(named("one.txt"), named("two.txt"));
    await waitFor(() => expect(send()).toBeEnabled());
    fireEvent.click(send());
    expect((await screen.findByRole("alert")).textContent).toBe("Chat not found.");
    expect(squares()).toEqual(["one.txt", "two.txt"]);
    fireEvent.click(send());
    await waitFor(() => expect(sent).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Remove one.txt" }));
    // Wait for the second failure because only one send can run at a time.
    await waitFor(() => {
      fireEvent.click(send());
      expect(sent).toHaveLength(3);
    });
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
    expect(sent[2]?.files).toEqual([uploadId(2)]);
  });
});

it("starts an upload even when another chat has a stuck upload", async () => {
  const started: string[] = [];
  const host = {
    postBytes: (path: string) => {
      started.push(new URL(path, "http://localhost").searchParams.get("name") ?? "");
      return new Promise<never>(() => {});
    },
  } as Partial<ChatsHost> as ChatsHost;
  const first = renderHook(() => useDraft("stuck-one"));
  const second = renderHook(() => useDraft("stuck-two"));
  act(() => first.result.current.attach(host, [named("a.txt"), named("b.txt")]));
  act(() => second.result.current.attach(host, [named("c.txt")]));
  await waitFor(() => expect(started).toEqual(["a.txt", "c.txt"]));
  act(() => {
    first.result.current.clear(host);
    second.result.current.clear(host);
  });
});

describe("files in the chat", () => {
  it.each([
    ["Ctrl+click", { ctrlKey: true }, 1],
    ["Middle-click", { button: 1 }, 1],
    ["a click", {}, 0],
  ])(
    "%s opens the file (Ctrl+click and middle-click keep the chat tab)",
    async (_, click, chatTabs) => {
      const files = [
        { name: "sample.png", kind: "png", size: 900, path: "resources/samples/sample.png" },
      ];
      await openChat({
        ...recorded.timeline,
        items: recorded.timeline.items.map((item) =>
          item.kind === "message" ? { ...item, files } : item,
        ),
      });
      const square = await screen.findByRole("button", { name: /^sample\.png/ }, firstPage);
      const title = recorded.head.thread.title;
      expect(screen.getAllByRole("tab", { name: title })).toHaveLength(1);
      if ("button" in click)
        fireEvent(square, new MouseEvent("auxclick", { ...click, bubbles: true }));
      else fireEvent.click(square, click);
      await screen.findByRole("tab", { name: /sample/ }, firstPage);
      expect(screen.queryAllByRole("tab", { name: title })).toHaveLength(chatTabs);
    },
  );

  it("opens a file when clicked in a sent message", async () => {
    const files = [
      { name: "sketch.png", kind: "png", size: 900, path: "resources/sketch.png" },
      { name: "lost.csv", kind: "file", size: 900, path: null },
    ];
    const { router } = await openChat({
      ...recorded.timeline,
      items: recorded.timeline.items.map((item) =>
        item.kind === "message" ? { ...item, files } : item,
      ),
    });
    const square = await screen.findByRole("button", { name: /^sketch\.png/ }, firstPage);
    expect(square.querySelector("img")?.getAttribute("src")).toContain(
      "/raw?path=resources%2Fsketch.png",
    );
    // Files that couldn't be saved have no button.
    expect(screen.getByRole("group", { name: /^lost\.csv/ })).toBeInTheDocument();
    fireEvent.click(square);
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ path: "resources/sketch.png" }),
    );
  });

  it("hides Retry when a file wasn't saved", async () => {
    const turns = recorded.timeline.turns.map((turn) => ({ ...turn, status: "failed" }));
    const withPath = (path: string | null) => ({
      ...recorded.timeline,
      turns,
      items: recorded.timeline.items.map((item) =>
        item.kind === "message"
          ? { ...item, files: [{ name: "a.csv", kind: "file", size: 3, path }] }
          : item,
      ),
    });
    await openChat(withPath("resources/a.csv"));
    expect(await screen.findByRole("button", { name: "Retry" }, firstPage)).toBeInTheDocument();
    cleanup();
    resetKeptChats();
    await openChat(withPath(null));
    expect(await screen.findByRole("group", { name: /^a\.csv/ }, firstPage)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("restores a waiting message's files to the box on Undo send", async () => {
    const upload = { id: uploadId(1), name: "sales.csv", kind: "file", size: 3 };
    const waiting = [
      {
        key: "waiting-key-1",
        turnId: "00000000-0000-7000-8000-0000000000e1",
        text: "",
        cut: false,
        files: [{ name: "sales.csv", kind: "file" }],
      },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    const answer = () => HttpResponse.json({ text: "", files: [upload] });
    const { names } = routes();
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.get("/v1/nests/:nestId/chats/threads/:id/queue/:key", answer),
      http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", answer),
    );
    const { box } = await openChat();
    const bubble = await screen.findByRole("group", { name: "Waiting message, sales.csv" });
    fireEvent.contextMenu(bubble);
    // There's no text to copy or select.
    expect(await screen.findAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Undo send" }));
    await waitFor(() => expect(squares()).toEqual(["sales.csv"]));
    expect(box).toHaveValue("");
    expect(names).toEqual([]);
  });
});
