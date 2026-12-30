import type {
  CollectionChange,
  FieldDefinition,
  FieldValue,
  PageField,
  PageFieldChange,
  PageFieldsAnswer,
} from "@nido/core/fields-contract";
import { http, HttpResponse } from "msw";
import { movesSoFar } from "@/test/move-labels";
import { demoItem } from "./demo-items";

// A page's properties that can be changed, for stories and tests: answers the API's routes from
// memory, close enough to Core for a screen.

const SAVED = {
  status: "saved",
  text: "",
  added: [],
  issues: [],
  view: null,
  skipped: [],
  blocks: null,
};

/** Finds any page where it's asked for, as its save looks it up first. */
export const pageLookup = http.get("*/v1/nests/:nestId/items/by-path", ({ request }) =>
  HttpResponse.json(
    {
      ...demoItem("resources/samples"),
      id: null,
      path: new URL(request.url).searchParams.get("path") ?? "",
    },
    movesSoFar(),
  ),
);

function valueOf(type: FieldDefinition["type"] | undefined, given: unknown): FieldValue {
  if (given === null) return { kind: "empty" };
  const text = String(given);
  switch (type) {
    case "number":
      return { kind: "number", number: Number(given) };
    case "checkbox":
      return { kind: "checkbox", checked: given === true };
    case "date":
      return { kind: "date", date: text };
    case "status":
    case "single-choice":
      return { kind: "choice", choice: text };
    case "multi-choice":
      return { kind: "choices", choices: Array.isArray(given) ? given.map(String) : [text] };
    case "url":
      return { kind: "url", url: text };
    case "text":
      return { kind: "text", text };
    default:
      return { kind: "written", written: given };
  }
}

const field = (name: string, definition: FieldDefinition | null, value: FieldValue): PageField => ({
  name,
  definition,
  value,
});

/** `sent` keeps each change's route and body, in order. */
export function propertyAnswers(
  start: Pick<PageFieldsAnswer, "fields" | "collection"> & { cut?: boolean },
) {
  let fields = start.fields;
  let collection = start.collection;
  let revision = 1;
  const sent: { route: string; body: unknown }[] = [];
  const saved = () => HttpResponse.json({ ...SAVED, revision: `r${(revision += 1)}` });

  const change = (made: PageFieldChange) => {
    const { name } = made;
    const taken = (wanted: string) => fields.some((each) => each.name === wanted);
    const define = (changes: Partial<FieldDefinition>) => {
      fields = fields.map((each) =>
        each.name === name && each.definition
          ? { ...each, definition: { ...each.definition, ...changes } }
          : each,
      );
    };
    if ((made.kind === "add" && taken(name)) || (made.kind === "rename" && taken(made.to))) {
      return HttpResponse.json({ status: "refused", reason: "name-taken" }, { status: 422 });
    }
    if (made.kind === "add") {
      const definition = { name, type: made.type, choices: [], show: null };
      fields = [...fields, field(name, definition, { kind: "empty" })];
      collection &&= { ...collection, fields: [...collection.fields, name] };
    } else if (made.kind === "rename") {
      define({ name: made.to });
      fields = fields.map((each) => (each.name === name ? { ...each, name: made.to } : each));
      collection &&= {
        ...collection,
        fields: collection.fields.map((each) => (each === name ? made.to : each)),
      };
    } else if (made.kind === "remove") {
      fields = fields.filter((each) => each.name !== name);
    } else if (made.kind === "type") {
      define({ type: made.type });
    }
    return saved();
  };

  const handlers = [
    pageLookup,
    http.get("*/v1/nests/:nestId/items/fields", () =>
      HttpResponse.json(
        { revision: `r${revision}`, fields, collection, issues: [], cut: start.cut ?? false },
        movesSoFar(),
      ),
    ),
    http.post<never, { name: string; value: unknown }>(
      "*/v1/nests/:nestId/items/fields/value",
      async ({ request }) => {
        const body = await request.json();
        sent.push({ route: "value", body });
        fields = fields.map((each) =>
          each.name === body.name
            ? { ...each, value: valueOf(each.definition?.type, body.value) }
            : each,
        );
        return saved();
      },
    ),
    http.post<never, { change: PageFieldChange }>(
      "*/v1/nests/:nestId/items/fields/change",
      async ({ request }) => {
        const body = await request.json();
        sent.push({ route: "page", body });
        return change(body.change);
      },
    ),
    http.post<never, { change: CollectionChange }>(
      "*/v1/nests/:nestId/items/collection/change",
      async ({ request }) => {
        const body = await request.json();
        sent.push({ route: "collection", body });
        return body.change.kind === "field" ? change(body.change.change) : saved();
      },
    ),
  ];
  return { handlers, sent };
}
