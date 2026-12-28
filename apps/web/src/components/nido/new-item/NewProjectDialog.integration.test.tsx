import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const projectsAddress = `${nest}/projects`;

/** Answers each create request with `answer` and keeps the bodies sent. */
function answerCreates(answer: () => Response): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
      bodies.push(await request.json());
      return answer();
    }),
  );
  return bodies;
}

const created = (path: string) => () =>
  HttpResponse.json({ path }, { status: 201, headers: { "nido-move-count": "made.1" } });

/** Opens the Projects view's + and picks New project; answers the dialog and its Name field. */
async function newProjectFromView() {
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "New project" }));
  const dialog = await screen.findByRole("dialog", { name: "New project" });
  const field = within(dialog).getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(field).toHaveFocus());
  return { dialog, field };
}

/** Picks `label` from the dialog's Template list, as a mouse does. */
function pickTemplate(dialog: HTMLElement, label: string) {
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Template" }));
  const option = within(document.body).getByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.click(option, { detail: 1 });
}

const showProjects = async () =>
  fireEvent.click(
    within(await screen.findByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
      name: "Projects",
    }),
  );

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the New project dialog", () => {
  it("offers only New project in the Projects view's +", async () => {
    renderNido(projectsAddress);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((row) => row.textContent),
    ).toEqual(["New project"]);
  });

  it("starts with General, at the Nest's top, and has Create, Cancel and Close", async () => {
    renderNido(projectsAddress);
    const { dialog } = await newProjectFromView();
    expect(within(dialog).getByRole("combobox", { name: "Template" })).toHaveTextContent("General");
    expect(
      within(dialog).getByRole("button", { name: "Choose folder" }),
    ).toHaveAccessibleDescription(`Location ${demoAnswers.nest.displayName}`);
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(expect.arrayContaining(["Create", "Cancel"]));
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it.each([
    ["General", "general"],
    ["Software", "software"],
    ["Research", "research"],
    ["Lightweight", "lightweight"],
  ] as const)("makes a Project from %s and opens it", async (label, template) => {
    const bodies = answerCreates(created("Kitchen"));
    const router = renderNido(projectsAddress);
    const { dialog, field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "Kitchen" } });
    pickTemplate(dialog, label);
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "project", folder: ".", name: "Kitchen", template }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "Kitchen" }));
    expect(router.state.location.state.seen).toBe("made.1");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("lists the new Project once it's made", async () => {
    let made = false;
    server.use(
      http.post("/v1/nests/:nestId/items/create", () => {
        made = true;
        return HttpResponse.json({ path: "projects/kitchen" }, { status: 201 });
      }),
      http.get("/v1/nests/:nestId/projects", () => {
        const answer = demoAnswers.projects.shown;
        const [first] = answer.items;
        if (!made || first === undefined) return undefined;
        const kitchen = { ...first, name: "kitchen", title: "Kitchen", path: "projects/kitchen" };
        return HttpResponse.json({ ...answer, items: [...answer.items, kitchen] });
      }),
    );
    renderNido(projectsAddress);
    const { dialog, field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "kitchen" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await showProjects();
    const list = await screen.findByRole("navigation", { name: "Projects" });
    expect(await within(list).findByRole("button", { name: "Kitchen" })).toBeInTheDocument();
  });

  it("puts the Project in the folder picked under Choose folder", async () => {
    const bodies = answerCreates(created("inbox/Kitchen"));
    renderNido(projectsAddress);
    const { dialog, field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "Kitchen" } });
    const change = within(dialog).getByRole("button", { name: "Choose folder" });
    expect(change).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(change);
    expect(change).toHaveAttribute("aria-expanded", "true");
    const folders = await within(dialog).findByRole("list", { name: "Location" });
    fireEvent.click(await within(folders).findByRole("button", { name: "inbox" }));
    expect(change).toHaveAccessibleDescription("Location inbox");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          kind: "project",
          folder: "inbox",
          folderSeen: "demo.0",
          name: "Kitchen",
          template: "general",
        },
      ]),
    );
  });

  it("keeps the dialog open with the reason when the name is taken", async () => {
    answerCreates(() =>
      HttpResponse.json(
        {
          error: {
            code: "name-taken",
            message: "Unable to create `general-project`: the name is taken",
            existing: "project",
          },
        },
        { status: 409 },
      ),
    );
    renderNido(projectsAddress);
    const { dialog, field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "general-project" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A Project with this name already exists in Personal.",
    );
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog", { name: "New project" })).toBeInTheDocument();
  });

  it("refuses a name with a / before asking", async () => {
    const bodies = answerCreates(created("x"));
    renderNido(projectsAddress);
    const { dialog, field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "a/b" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("A name can't contain /.");
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
    expect(bodies).toEqual([]);
  });

  it("makes nothing on Escape, and gives focus back to the +", async () => {
    const bodies = answerCreates(created("x"));
    renderNido(projectsAddress);
    const { field } = await newProjectFromView();
    fireEvent.change(field, { target: { value: "Kitchen" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add" })).toHaveFocus());
    expect(bodies).toEqual([]);
  });
});

describe("the Projects list's header", () => {
  it("filters the Projects by title, and says when nothing matches", async () => {
    renderNido(nest);
    await showProjects();
    const list = await screen.findByRole("navigation", { name: "Projects" });
    await within(list).findByRole("button", { name: "General Project" });
    const filter = await screen.findByRole("textbox", { name: "Search projects" });
    // By the title shown, with its space.
    fireEvent.change(filter, { target: { value: "SOFTWARE P" } });
    await waitFor(() =>
      expect(within(list).queryByRole("button", { name: "General Project" })).toBeNull(),
    );
    expect(within(list).getByRole("button", { name: "Software Project" })).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "zebra" } });
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });

  it("opens New project with Location where New puts an item", async () => {
    const bodies = answerCreates(created("projects/general-project/Kitchen"));
    renderNido(projectsAddress);
    // The Projects view puts it at the Nest's top.
    fireEvent.click(await screen.findByRole("button", { name: "New project" }));
    let dialog = await screen.findByRole("dialog", { name: "New project" });
    expect(
      within(dialog).getByRole("button", { name: "Choose folder" }),
    ).toHaveAccessibleDescription(`Location ${demoAnswers.nest.displayName}`);
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Name" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // With a Project open, inside it.
    const list = await screen.findByRole("navigation", { name: "Projects" });
    fireEvent.click(within(list).getByRole("button", { name: "General Project" }));
    await waitFor(() =>
      expect(within(list).getByRole("button", { name: "General Project" })).toHaveAttribute(
        "aria-current",
        "page",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    dialog = await screen.findByRole("dialog", { name: "New project" });
    expect(
      within(dialog).getByRole("button", { name: "Choose folder" }),
    ).toHaveAccessibleDescription("Location projects/general-project");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Kitchen" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          kind: "project",
          folder: "projects/general-project",
          folderSeen: "demo.0",
          name: "Kitchen",
          template: "general",
        },
      ]),
    );
  });
});
