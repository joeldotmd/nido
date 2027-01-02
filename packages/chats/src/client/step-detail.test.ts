import { describe, expect, test } from "bun:test";
import type { StepDetail } from "../contract";
import type { ChatsHost } from "./host";
import {
  cutWords,
  loadStep,
  plainLabel,
  requestFields,
  responseText,
  sizeWords,
} from "./step-detail";

describe("an opened step's request", () => {
  test("names each input in plain words", () => {
    expect(plainLabel("file_path")).toBe("File path");
    expect(plainLabel("filePath")).toBe("File path");
    expect(plainLabel("case-sensitive")).toBe("Case sensitive");
    expect(plainLabel("command")).toBe("Command");
    expect(plainLabel("-i")).toBe("-i");
    expect(plainLabel("-A")).toBe("-A");
  });

  test("keeps the order of request fields and formats non-string values as JSON", () => {
    const request = JSON.stringify({
      pattern: "redirect",
      path: "src/auth",
      "-i": true,
      glob: null,
      paths: ["a.ts", "b.ts"],
    });
    expect(requestFields(request)).toEqual([
      { label: "Pattern", value: "redirect" },
      { label: "Path", value: "src/auth" },
      { label: "-i", value: "true" },
      { label: "Glob", value: "null" },
      { label: "Paths", value: '[\n  "a.ts",\n  "b.ts"\n]' },
    ]);
  });

  test("leaves requests that are not JSON objects as plain text", () => {
    expect(requestFields("ls -la")).toBeNull();
    expect(requestFields('["a"]')).toBeNull();
    expect(requestFields('"text"')).toBeNull();
    expect(requestFields(null)).toBeNull();
  });
});

describe("an opened step's response", () => {
  test("strips terminal formatting, links and the final newline", () => {
    expect(responseText("\u001b[32m1 pass\u001b[0m\n\u001b[31m0 fail\u001b[0m\n")).toBe(
      "1 pass\n0 fail",
    );
    expect(responseText("\u001b]8;;https://x.test\u0007link\u001b]8;;\u0007\n")).toBe("link");
    expect(responseText("one\n\n")).toBe("one\n");
    expect(responseText(null)).toBeNull();
  });

  test('says how much of a cut response shows: "Showing the first 1 MB of 3.2 MB."', () => {
    const shown = "x".repeat(1_048_576);
    expect(cutWords({ response: shown, responseCut: { bytes: 3_355_443 } })).toBe(
      "Showing the first 1 MB of 3.2 MB.",
    );
    expect(cutWords({ response: shown, responseCut: null })).toBeNull();
  });

  test("gives sizes in MB, or KB under a megabyte, with one decimal at most", () => {
    expect(sizeWords(1_048_576)).toBe("1 MB");
    expect(sizeWords(1_048_570)).toBe("1 MB");
    expect(sizeWords(12_582_912)).toBe("12 MB");
    expect(sizeWords(1_610_612)).toBe("1.5 MB");
    expect(sizeWords(655_360)).toBe("640 KB");
  });
});

describe("loading a step", () => {
  test("loads step details by the ID in the timeline", async () => {
    const step: StepDetail = {
      id: "0193a3f0-1c2b-7d4e-8f90-123456789abc:2",
      turnId: "0193a3f0-1c2b-7d4e-8f90-123456789abc",
      kind: "execute",
      title: "bun test",
      request: '{"command":"bun test"}',
      response: "1 pass\n",
      responseCut: null,
      locations: [],
      status: "finished",
      startedAt: "2026-12-01T14:02:11Z",
      endedAt: "2026-12-01T14:02:12Z",
    };
    const asked: string[] = [];
    const host: ChatsHost = {
      get: async (path, guard) => {
        asked.push(path);
        const answer = { step };
        if (!guard(answer)) throw new Error("refused");
        return answer;
      },
      post: () => Promise.reject(new Error("Not used here")),
      postBytes: () => Promise.reject(new Error("Not used here")),
      patch: () => Promise.reject(new Error("Not used here")),
      delete: () => Promise.reject(new Error("Not used here")),
      follow: () => ({ close() {} }),
      fileUrl: (path) => path,
      pdfPicture: async () => null,
      openFile: () => {},
      itemAddress: () => "",
    };
    const signal = new AbortController().signal;
    expect(await loadStep(host, "CONV-0123456789abcdef01234567", step.id, signal)).toEqual(step);
    expect(asked).toEqual([
      `/chats/threads/CONV-0123456789abcdef01234567/steps/${encodeURIComponent(step.id)}`,
    ]);
  });
});
