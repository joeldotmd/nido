import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { forgetTabPlaces } from "@/components/nido/tab-places";
import { forgetMoves } from "./move-labels";
import { server } from "./msw-server";

// Tests that render the whole app wait for its pages, which are slow on a busy machine.
configure({ asyncUtilTimeout: 4000 });

// Tests that stub `fetch` themselves don't reach the server.
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
// Each test starts in a window of its own, so the tabs another test opened don't carry over. Tests
// that run in Node have no window.
afterEach(() => globalThis.sessionStorage?.clear());
// Nor does where a tab was left, kept in memory, such as its scroll or Open anyway.
afterEach(forgetTabPlaces);
// Nor do the title moves another test's answers told of.
afterEach(forgetMoves);
afterAll(() => server.close());
