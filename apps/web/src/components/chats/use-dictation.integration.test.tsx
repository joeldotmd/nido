import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { speechKey } from "@/api/chats-queries";
import { server } from "@/test/msw-server";
import { resetDrafts, useDraft } from "./use-draft";
import { useDictation } from "./use-dictation";

const microphone = vi.hoisted(() => ({
  speak: () => {},
  stop: vi.fn(async () => {}),
}));
vi.mock("@nido/chats/client", async (original) => ({
  ...(await original<typeof import("@nido/chats/client")>()),
  microphoneProblem: () => null,
  openMicrophone: async ({ onSound }: { onSound(piece: Int16Array<ArrayBuffer>): void }) => {
    microphone.speak = () => onSound(new Int16Array(4_000));
    return { stop: microphone.stop, level: () => 0 };
  },
}));

afterEach(() => {
  resetDrafts();
  localStorage.clear();
});

/** Start dictating after typing a draft and wait for the first words. */
async function dictating() {
  const dictation = "/v1/chats/speech/dictations/0193a3f0-1c2b-7d4e-8f90-123456789abc";
  const sizes: number[] = [];
  server.use(
    http.get("/v1/chats/speech", () =>
      HttpResponse.json({ supported: true, inUse: "sample-model", models: [] }),
    ),
    http.post("/v1/chats/speech/dictations", () =>
      HttpResponse.json({ id: dictation.split("/").at(-1) }),
    ),
    http.post(`${dictation}/sound`, async ({ request }) => {
      sizes.push((await request.arrayBuffer()).byteLength);
      return HttpResponse.json({ text: "from this week", tail: "" });
    }),
    http.post(`${dictation}/finish`, () => HttpResponse.json({ text: "and last week", tail: "" })),
    http.delete(dictation, () => HttpResponse.json({ text: "", tail: "" })),
  );
  const client = new QueryClient();
  const hook = renderHook(
    () => {
      const draft = useDraft("chat");
      return { draft, dictation: useDictation(draft) };
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const { result } = hook;
  await waitFor(() => expect(result.current.dictation).not.toBeNull());
  act(() => result.current.draft.setText("Read my notes"));
  act(() => result.current.dictation?.start());
  await waitFor(() => expect(result.current.dictation?.state.phase).toBe("listening"));
  act(() => microphone.speak());
  await waitFor(() => expect(result.current.dictation?.state.text).toBe("from this week"));
  expect(sizes).toEqual([8_000]);
  return hook;
}

function readDraft() {
  const { result } = renderHook(() => useDraft("chat"));
  return () => result.current.text;
}

it("keeps the last words in the draft when the chat closes", async () => {
  const { result, unmount } = await dictating();
  // Until dictation ends, the words appear in the box but stay out of the draft.
  expect(result.current.draft.text).toBe("Read my notes");

  unmount();
  expect(microphone.stop).toHaveBeenCalled();
  const text = readDraft();
  await waitFor(() => expect(text()).toBe("Read my notes from this week and last week"));
});

it("keeps words transcribed before a reload during dictation", async () => {
  const { unmount } = await dictating();
  const stored = { ...localStorage };
  unmount();
  const text = readDraft();
  await waitFor(() => expect(text()).toContain("and last week"));
  // Simulate a reload by restoring local storage from mid-dictation and clearing memory.
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  act(resetDrafts);
  expect(text()).toBe("Read my notes from this week");
});

it("restores the saved draft when dictation is discarded", async () => {
  const { result } = await dictating();
  act(() => result.current.dictation?.discard());
  act(resetDrafts);
  expect(result.current.draft.text).toBe("Read my notes");
});

it("lists installed models, keeps the old one on failure, and switches on retry", async () => {
  const model = (id: string, state: string) => ({
    id,
    name: id,
    shortName: id,
    maker: "Sample",
    license: "MIT",
    credit: null,
    downloadBytes: 1,
    installedBytes: null,
    memoryBytes: 1,
    wordErrorRate: null,
    speed: null,
    languages: ["English"],
    state,
  });
  const answer = {
    supported: true,
    inUse: "one",
    models: [model("one", "installed"), model("two", "installed"), model("three", "not-installed")],
  };
  let refuse = true;
  server.use(
    http.get("/v1/chats/speech", () => HttpResponse.json(answer)),
    http.post("/v1/chats/speech/models/two/use", () =>
      refuse ? HttpResponse.error() : HttpResponse.json({ ...answer, inUse: "two" }),
    ),
  );
  const client = new QueryClient();
  const { result } = renderHook(() => useDictation(useDraft("chat")), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current?.models?.inUse).toBe("one"));
  const models = () => result.current!.models!;
  expect(models().installed.map(({ id }) => id)).toEqual(["one", "two"]);
  act(() => models().onUse("two"));
  await waitFor(() => expect(models().error).toBeInstanceOf(Error));
  expect(models().inUse).toBe("one");
  refuse = false;
  act(() => models().onUse("two"));
  await waitFor(() => expect(models().inUse).toBe("two"));
  expect(models().error).toBeNull();

  // Settings can switch the model too, which also clears the error.
  refuse = true;
  act(() => models().onUse("two"));
  await waitFor(() => expect(models().error).toBeInstanceOf(Error));
  act(() => client.setQueryData(speechKey, { ...answer, inUse: "one" }));
  await waitFor(() => expect(models().inUse).toBe("one"));
  expect(models().error).toBeNull();
});
