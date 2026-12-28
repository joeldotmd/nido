import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const inbox = demoAnswers.byPath["inbox"];
const inboxAddress = `${nest}/d/inbox-${compactId(inbox?.id ?? "")}`;
const page = demoAnswers.byPath["resources/manual-page"];
const pageAddress = `${nest}/p/manual-page-${compactId(page?.id ?? "")}`;

/** Answers each create request with the Page at `made` and keeps the bodies sent. */
function answerCreates(made: string): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ path: made }, { status: 201 });
    }),
  );
  return bodies;
}

/** Opens the main panel's + and returns its rows' names. */
async function openAdd(): Promise<string[]> {
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  const menu = await screen.findByRole("menu");
  return within(menu)
    .getAllByRole("menuitem")
    .map((row) => row.textContent ?? "");
}

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("New page in the main panel's +", () => {
  it.each([
    ["a folder's contents", inboxAddress, "inbox"],
    ["a Page's contents", `${pageAddress}?mode=contents`, "resources/manual-page"],
  ])("makes an Untitled Page in %s at once and opens it", async (_place, address, folder) => {
    const made = `${folder}/Untitled`;
    const bodies = answerCreates(made);
    const router = renderNido(address);
    expect((await openAdd())[0]).toBe("New page");
    fireEvent.click(screen.getByRole("menuitem", { name: "New page" }));
    await waitFor(() => expect(bodies).toEqual([{ kind: "page", folder, folderSeen: "demo.0" }]));
    await waitFor(() => expect(router.state.location.search).toEqual({ path: made }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers only New page in the Pages view, and makes it at the Nest's top", async () => {
    const bodies = answerCreates("Untitled");
    const router = renderNido(`${nest}/pages`);
    await screen.findByRole("heading", { level: 1, name: "Pages" });
    expect(await openAdd()).toEqual(["New page"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "New page" }));
    await waitFor(() => expect(bodies).toEqual([{ kind: "page", folder: "." }]));
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "Untitled" }));
  });
});
