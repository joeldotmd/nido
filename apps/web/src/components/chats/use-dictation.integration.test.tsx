import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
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

it("keeps the last words in the draft when the chat closes", async () => {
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
      return HttpResponse.json({ text: "from this week" });
    }),
    http.post(`${dictation}/finish`, () => HttpResponse.json({ text: "and last week" })),
  );
  const client = new QueryClient();
  const { result, unmount } = renderHook(
    () => {
      const draft = useDraft("chat");
      return { draft, dictation: useDictation(draft.appendWords) };
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.dictation).not.toBeNull());
  act(() => result.current.draft.setText("Read my notes"));
  act(() => result.current.dictation?.start());
  await waitFor(() => expect(result.current.dictation?.state.phase).toBe("listening"));
  act(() => microphone.speak());
  await waitFor(() => expect(result.current.dictation?.state.text).toBe("from this week"));
  expect(sizes).toEqual([8_000]);
  // Until dictation ends, the words appear in the box but stay out of the saved draft.
  expect(result.current.draft.text).toBe("Read my notes");

  unmount();
  expect(microphone.stop).toHaveBeenCalled();
  const draft = renderHook(() => useDraft("chat"));
  await waitFor(() =>
    expect(draft.result.current.text).toBe("Read my notes from this week and last week"),
  );
});
