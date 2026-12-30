import type {
  FieldType,
  PageField,
  PageFieldChange,
  PageFieldsAnswer,
} from "@nido/core/fields-contract";
import { toast } from "@nido/ui";
import { useEffect, useRef, useState } from "react";
import { seenWith } from "@/api/readings";
import { isTooLarge } from "../collection/field-text";
import { fieldRequestProblem, propertyChangeProblem } from "../collection/field-sentences";
import { useItemSaves, type SaveResult } from "../collection/use-item-saves";
import { usePropertyChanges, type PropertyOwner } from "../collection/use-property-changes";
import type { PagePlace } from "../collection/use-page-turns";
import { DeleteDialog } from "../trash/DeleteDialog";
import { AddProperty } from "./AddProperty";
import { PropertyLabel } from "./PropertyLabel";
import { PropertyName } from "./PropertyName";
import { PropertyValue } from "./PropertyValue";

const ROW =
  "grid grid-cols-[118px_minmax(0,1fr)] items-start gap-x-1 sm:grid-cols-[164px_minmax(0,1fr)] sm:gap-x-2";

/** Whether a page shows a property without being asked: when it has a value, unless it says else. */
function showsItself({ definition, value }: PageField): boolean {
  if (definition?.show === "always") return true;
  return definition?.show !== "never" && value.kind !== "empty";
}

/**
 * A page's properties, under its title: its Collection's in their order, then its own. Each value
 * is changed in its place, and a property's menu changes the property. Empty ones are left out, and
 * Add property, the last row, brings them back or makes a new one. Without `editable` they're only
 * shown.
 */
export function PageProperties({
  page,
  read,
  editable,
}: {
  page: PagePlace & { title: string };
  read: PageFieldsAnswer;
  editable: boolean;
}) {
  const { fields, collection } = read;
  const pageOwner: PropertyOwner = {
    kind: "page",
    id: page.id,
    path: page.path,
    seen: page.seen,
  };
  const collectionOwner: PropertyOwner | null = collection && {
    kind: "collection",
    id: null,
    ...seenWith(read, collection.path),
  };
  const isShared = (name: string) => collection?.fields.includes(name) ?? false;
  const ownerOf = (name: string) => (isShared(name) && collectionOwner) || pageOwner;
  const { saveValue } = useItemSaves(page);
  const changeOwn = usePropertyChanges(pageOwner);
  const changeShared = usePropertyChanges(collectionOwner ?? pageOwner);

  // Shown though they're empty or hidden: those picked from Add property, and new ones.
  const [asked, setAsked] = useState<readonly string[]>([]);
  // The one just asked for, whose editor opens.
  const [opening, setOpening] = useState<string | null>(null);
  // The new property being named. Each has its own field, so one can be named while another saves.
  const [adding, setAdding] = useState<{ id: number; type: FieldType } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ name: string; label: HTMLElement | null } | null>(
    null,
  );
  const addButton = useRef<HTMLButtonElement>(null);
  const addingRow = useRef<HTMLDivElement>(null);
  const adds = useRef(0);

  const isShown = (field: PageField) => showsItself(field) || asked.includes(field.name);
  const shown = fields.filter(isShown);
  const left = fields.filter((field) => !isShown(field));
  // Once it has a value it shows by itself, and hides again when that's cleared.
  const settled = fields.filter((field) => showsItself(field) && asked.includes(field.name));
  if (settled.length > 0) {
    setAsked(asked.filter((name) => settled.every((field) => field.name !== name)));
  }
  // An editor opens once, as its row appears.
  const opened = opening !== null && shown.some(({ name }) => name === opening);
  useEffect(() => {
    if (opened) setOpening(null);
  }, [opened]);
  const showRow = (name: string) => setAsked((names) => [...names, name]);
  const ask = (name: string) => {
    showRow(name);
    setOpening(name);
  };

  // The property whose name takes the focus after its rename, once its row is there, unless the
  // focus went elsewhere.
  const area = useRef<HTMLDivElement>(null);
  const renamed = useRef<string | null>(null);
  useEffect(() => {
    if (renamed.current === null) return;
    const rows = area.current?.querySelectorAll<HTMLElement>("[data-property]") ?? [];
    const row = [...rows].find(({ dataset }) => dataset.property === renamed.current);
    if (!row) return;
    renamed.current = null;
    if (document.activeElement === document.body) row.querySelector("button")?.focus();
  });

  // A row that goes with the focus in it, as a cleared one does, leaves it on Add property.
  const focused = useRef<string | null>(null);
  const names = shown.map(({ name }) => name).join("\n");
  useEffect(() => {
    const last = focused.current;
    if (last === null || document.activeElement !== document.body) return;
    if (names.split("\n").includes(last)) return;
    focused.current = null;
    addButton.current?.focus();
  }, [names]);

  /** Changes the property `name` where it's defined; a new one goes to the Collection, if any. */
  const change = async (name: string, made: PageFieldChange): Promise<SaveResult> => {
    const shared =
      made.kind === "add" ? fields.every((field) => field.name !== name) : isShared(name);
    const inCollection = shared && collection !== null;
    const to = made.kind === "rename" ? made.to : name;
    try {
      const answer = await (inCollection ? changeShared : changeOwn)(() => made);
      const problem = propertyChangeProblem(
        answer,
        name,
        to,
        inCollection ? collection.title : null,
      );
      if (problem !== null) return { saved: false, problem };
      const skipped = answer?.status === "saved" && "skipped" in answer ? answer.skipped.length : 0;
      if (skipped > 0) {
        toast.add({
          title: `The change to “${name}” wasn't saved on ${skipped === 1 ? "one page" : `${skipped} pages`}.`,
        });
      }
      return { saved: true };
    } catch (error) {
      const place = inCollection ? "collection" : "page";
      return { saved: false, problem: fieldRequestProblem(error, name, undefined, place) };
    }
  };
  const say = (name: string, result: SaveResult) => {
    if (result.saved || result.problem === null) return;
    toast.add({ title: `The change to “${name}” wasn't saved.`, description: result.problem });
  };
  /** Deletes a property with no kind, which is only its value. */
  const clear = async ({ name, value }: PageField) => {
    say(name, await saveValue({ name, type: null, shown: value }, null));
  };
  const changeOrSay = async (name: string, made: PageFieldChange) => {
    say(name, await change(name, made));
  };

  return (
    <div
      ref={area}
      role="group"
      aria-label="Properties"
      className="text-ui-base mt-3.5 max-w-4xl"
      onFocus={({ target }) => {
        focused.current = target.closest<HTMLElement>("[data-property]")?.dataset.property ?? null;
      }}
      onBlur={({ relatedTarget }) => {
        if (relatedTarget) focused.current = null;
      }}
    >
      {shown.map((field) => {
        const { name, definition } = field;
        const tooLarge = isTooLarge(read.cut, field);
        return (
          <div key={name} data-property={name} className={ROW}>
            {renaming === name ? (
              <PropertyName
                type={definition?.type ?? null}
                name={name}
                onSave={async (to) => {
                  renamed.current = to;
                  const result = await change(name, { kind: "rename", name, to });
                  if (result.saved) {
                    showRow(to);
                    setRenaming(null);
                  } else {
                    renamed.current = null;
                  }
                  return result;
                }}
                onClose={(away) => {
                  renamed.current = away ? null : name;
                  setRenaming(null);
                }}
              />
            ) : (
              <PropertyLabel
                field={field}
                collection={isShared(name) ? (collection?.title ?? null) : null}
                editable={editable && !tooLarge}
                onRename={() => setRenaming(name)}
                onChangeKind={(type) => {
                  if (type === definition?.type) return;
                  // A property with no kind gets a definition; its value stays.
                  void changeOrSay(name, { kind: definition ? "type" : "add", name, type });
                }}
                onRemove={(label) => {
                  if (isShared(name)) setRemoving({ name, label });
                  else if (!definition) void clear(field);
                  else void changeOrSay(name, { kind: "remove", name });
                }}
              />
            )}
            <div className="min-w-0">
              <PropertyValue
                page={page}
                field={field}
                owner={ownerOf(name)}
                editable={editable}
                tooLarge={tooLarge}
                startOpen={opening === name}
              />
            </div>
          </div>
        );
      })}
      {adding === null ? null : (
        <div key={adding.id} ref={addingRow} className={ROW}>
          <PropertyName
            type={adding.type}
            onSave={async (name) => {
              const row = addingRow.current;
              const result = await change(name, { kind: "add", name, type: adding.type });
              if (result.saved) {
                // Its editor takes the focus, so it opens only if the name still has it.
                if (row?.contains(document.activeElement)) ask(name);
                else showRow(name);
                setAdding((now) => (now?.id === adding.id ? null : now));
              } else if (!row?.isConnected) {
                say(name, result);
              }
              return result;
            }}
            onClose={(away) => {
              setAdding(null);
              if (!away) addButton.current?.focus();
            }}
          />
          <div className="text-muted-foreground px-2 py-1.75 leading-5 max-sm:py-2.5">Empty</div>
        </div>
      )}
      {editable ? (
        <AddProperty
          left={left}
          collection={collection?.title ?? null}
          button={addButton}
          onShow={ask}
          onNew={(type) => setAdding({ id: (adds.current += 1), type })}
        />
      ) : null}
      <DeleteDialog
        question={
          removing === null
            ? null
            : {
                title: "Delete property",
                text: `Deleting “${removing.name}” will also delete its values from all pages in ${collection ? `“${collection.title}”` : "this Collection"}.`,
                // Its row may be gone by then.
                returnFocus: () =>
                  removing.label?.isConnected ? removing.label : addButton.current,
              }
        }
        onConfirm={() => {
          if (removing !== null) {
            const { name } = removing;
            void changeOrSay(name, { kind: "remove", name });
          }
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
