import { Button, Sheet, SheetContent, SheetTitle, Skeleton, UiIcon } from "@nido/ui";
import { type ReactNode, useEffect, useState } from "react";
import { cutWords, requestFields, responseText } from "../client/step-detail";
import { stepWords } from "../client/step-words";
import type { StepDetail, TimelineItem } from "../contract";
import { RecordRow } from "./RecordRow";
import { StepRow } from "./StepRow";
import { ThinkingRow } from "./ThinkingRow";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

/** Loads one step's details. */
export type LoadStep = (stepId: string, signal: AbortSignal) => Promise<StepDetail>;
/** What shows in place of details that didn't load: why, with Try again calling `retry`. */
export type StepLoadError = (error: unknown, retry: () => void) => ReactNode;

type Loaded =
  | { state: "loading" }
  | { state: "loaded"; detail: StepDetail }
  | { state: "failed"; error: unknown };

/** The step's details, loaded once, and again on `retry`. */
function useStepDetail(stepId: string, load: LoadStep): [Loaded, () => void] {
  const [tries, setTries] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  useEffect(() => {
    const abort = new AbortController();
    setLoaded({ state: "loading" });
    load(stepId, abort.signal).then(
      (detail) => setLoaded({ state: "loaded", detail }),
      (error: unknown) => {
        if (!abort.signal.aborted) setLoaded({ state: "failed", error });
      },
    );
    return () => abort.abort();
  }, [stepId, load, tries]);
  return [loaded, () => setTries((count) => count + 1)];
}

const label = "text-ui-xs text-muted-foreground font-semibold";
const code = "m-0 font-mono text-[12.5px] leading-[1.55] whitespace-pre text-foreground";

/** Show JSON object fields as labels and values. Show other requests as plain text. */
function Request({ request }: { request: string }) {
  const fields = requestFields(request);
  if (fields === null) return <pre className={code}>{request}</pre>;
  return (
    <dl className="text-ui-sm grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3.5 gap-y-1">
      {fields.map(({ label: name, value }, index) => (
        <div key={index} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="text-foreground m-0 font-mono text-[12.5px] leading-[1.55] break-words whitespace-pre-wrap">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The line under a cut response. */
function Cut({ detail }: { detail: StepDetail }) {
  const words = cutWords(detail);
  return words ? (
    <p className="text-ui-sm text-muted-foreground border-border mt-2 border-t pt-1.5">{words}</p>
  ) : null;
}

/** The command a step ran, when it's a command. */
function commandOf(detail: StepDetail): string | null {
  if (detail.kind !== "execute") return null;
  const command = requestFields(detail.request)?.find(({ label: name }) => name === "Command");
  return command?.value ?? null;
}

/**
 * A step's details in sections: "Request", its inputs as labels and values, then "Response", what
 * came back as it is, in a code block. A section with nothing in it is left out. `inBlock`: the
 * desktop block, where a command shows as a terminal does, "$ bun test" and its output.
 */
function DetailSections({ detail, inBlock }: { detail: StepDetail; inBlock: boolean }) {
  const response = responseText(detail.response);
  const command = inBlock ? commandOf(detail) : null;
  if (command !== null) {
    return (
      <>
        <pre className={code}>{`$ ${command}${response ? `\n${response}` : ""}`}</pre>
        <Cut detail={detail} />
      </>
    );
  }
  const responseBox = inBlock
    ? code
    : `${code} border-border bg-muted overflow-x-auto rounded-inset border px-3 py-2`;
  return (
    <div className="flex flex-col gap-1">
      {detail.request ? (
        <section className="flex flex-col gap-1">
          <h3 className={label}>Request</h3>
          <Request request={detail.request} />
        </section>
      ) : null}
      {response !== null ? (
        <section className="mt-2 flex flex-col gap-1">
          <h3 className={label}>Response</h3>
          <pre className={responseBox}>{response}</pre>
          <Cut detail={detail} />
        </section>
      ) : null}
    </div>
  );
}

/** Loading shapes, the details as they load, or why they didn't. */
function Details({
  stepId,
  load,
  loadError,
  inBlock,
}: {
  stepId: string;
  load: LoadStep;
  loadError: StepLoadError;
  inBlock: boolean;
}) {
  const [loaded, retry] = useStepDetail(stepId, load);
  if (loaded.state === "failed") return <>{loadError(loaded.error, retry)}</>;
  if (loaded.state === "loading") {
    return (
      <div role="status" aria-label="Loading step" className="flex flex-col gap-2 py-1">
        {["w-1/3", "w-full", "w-2/3"].map((width, line) => (
          <Skeleton key={line} className={`h-3.5 ${width}`} />
        ))}
      </div>
    );
  }
  return <DetailSections detail={loaded.detail} inBlock={inBlock} />;
}

/**
 * On desktop, `StepRow` renders these details directly below the gray header. The details have
 * a fixed height so long output scrolls without moving the header or expanding the chat.
 */
export function StepBlock({
  id,
  step,
  load,
  loadError,
}: {
  id: string;
  step: StepItem;
  load: LoadStep;
  loadError: StepLoadError;
}) {
  const { verb, detail } = stepWords(step);
  return (
    // Make the region focusable so it can be scrolled with the keyboard.
    <div
      id={id}
      role="region"
      aria-label={`${verb ?? ""} ${detail}`.trim()}
      tabIndex={0}
      className="focus-visible:ring-ring h-42 overflow-auto px-3 py-2 outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
    >
      <Details stepId={step.id} load={load} loadError={loadError} inBlock />
    </div>
  );
}

/** A reply's note between steps: its first lines, as plain text with a dot. */
function Note({ text }: { text: string }) {
  return (
    <li className="text-ui-sm text-muted-foreground flex items-start gap-2.5 px-1 py-2">
      <span
        aria-hidden="true"
        className="bg-muted-foreground mx-1 mt-2 size-1.5 shrink-0 rounded-full"
      />
      <span dir="auto" className="line-clamp-3 min-w-0">
        {text}
      </span>
    </li>
  );
}

/**
 * The phone sheet shows the Summary list when `stepId` is null. Tap a completed step to
 * see its request and response in the same sheet. Back returns to the list. Close the sheet
 * with the close button, a tap outside, or Escape.
 */
export function StepSheet({
  items,
  stepId,
  onShow,
  onClose,
  load,
  loadError,
  returnFocus,
}: {
  /** Steps, thoughts, notes, and permission decisions in timeline order. */
  items: readonly TimelineItem[];
  stepId: string | null;
  onShow: (stepId: string | null) => void;
  onClose: () => void;
  load: LoadStep;
  loadError: StepLoadError;
  /**
   * Resolve the focus target on close because a summary may have replaced the opener.
   */
  returnFocus?(): HTMLElement | null;
}) {
  const shown = items.find((item): item is StepItem => item.kind === "step" && item.id === stepId);
  const words = shown ? stepWords(shown) : null;
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent
        onCloseAutoFocus={(event) => {
          const back = returnFocus?.();
          if (!back?.isConnected) return;
          event.preventDefault();
          back.focus();
        }}
        side="bottom"
        className="rounded-t-sheet max-h-[85dvh] gap-0 px-0 pt-2 pb-[env(safe-area-inset-bottom)]"
      >
        <div
          aria-hidden
          className="bg-muted-foreground/30 rounded-round mx-auto mb-1.5 h-1 w-9 shrink-0"
        />
        <div className="flex min-h-(--touch-target-size) shrink-0 items-center gap-1 ps-2 pe-14">
          {shown ? (
            <Button variant="ghost" size="icon" aria-label="Back" onClick={() => onShow(null)}>
              <UiIcon icon="ui.navigation.back" />
            </Button>
          ) : null}
          <SheetTitle className={`me-0 min-w-0 truncate ${shown ? "" : "ps-2"}`}>
            {words ? (
              <>
                {words.verb ? `${words.verb} ` : null}
                <span className="text-muted-foreground font-mono text-[0.9em] font-normal">
                  {words.detail}
                </span>
              </>
            ) : (
              "Summary"
            )}
          </SheetTitle>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6">
          {shown ? (
            <Details
              key={shown.id}
              stepId={shown.id}
              load={load}
              loadError={loadError}
              inBlock={false}
            />
          ) : (
            <ul className="flex flex-col">
              {items.map((item) =>
                item.kind === "step" ? (
                  <StepRow key={item.id} step={item} opens="here" onOpen={() => onShow(item.id)} />
                ) : item.kind === "thinking" ? (
                  <ThinkingRow key={item.id} item={item} />
                ) : item.kind === "record" ? (
                  <li key={item.id} className="px-1">
                    <RecordRow record={item} />
                  </li>
                ) : item.kind === "reply-text" && item.text.trim() !== "" ? (
                  <Note key={item.id} text={item.text} />
                ) : null,
              )}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
