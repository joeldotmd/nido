import type { AppRequest } from "@nido/core/content-contract";
import { Button } from "@nido/ui";
import { useEffect, useRef, type ReactNode } from "react";
import { changeErrorReason, useAnswerAppRequest, useAppRequest } from "@/api/apps-queries";
import { accessErrorReason } from "@/api/devices-queries";
import { cn } from "@/lib/utils";
import { LoadError } from "../LoadError";
import { NidoLogo } from "../NidoLogo";
import { BoxSkeleton, TextSkeleton } from "../TextSkeleton";
import { usePlaceholderTiming } from "../use-placeholder-timing";
import { MessagesToTry } from "./MessagesToTry";

const CHANGE_MESSAGES = [
  "Use Nido to create a shopping list with milk and bread.",
  "Use Nido to save a summary of this chat as a page.",
  "Use Nido to create a packing list for a weekend trip.",
];

function requestText(request: AppRequest): { title: string; text: string } {
  const { app } = request;
  switch (request.status) {
    case "waiting":
      return {
        title: `Allow ${app} to make changes?`,
        text: `${app} will be able to create, edit, move, and rename files in your Nests and repositories. You can turn this off at any time in Settings › Connected apps.`,
      };
    case "allowed":
      return {
        title: `${app} can now make changes`,
        text: `Go back to ${app} and tell it to continue.`,
      };
    case "denied":
      return {
        title: `${app} can't make changes`,
        text: "You can allow changes later in Settings › Connected apps.",
      };
    case "expired":
      // A null app means the link is unknown: it was mistyped or the app was removed.
      return {
        title: app ? "Request expired" : "Request not found",
        text: `To get a new link, ask ${app ?? "the app"} to make the change again.`,
      };
  }
}

function PageFrame({ children }: { children: ReactNode }) {
  return (
    <main className="bg-canvas text-foreground min-h-app grid place-items-center px-6 py-12 max-sm:px-5 max-sm:py-10">
      <div className="flex w-full max-w-[19rem] flex-col items-center">
        <NidoLogo size={48} decorative />
        {children}
      </div>
    </main>
  );
}

export function AllowAppPage({ code }: { code: string }) {
  const { data: request, error, isPending, refetch } = useAppRequest(code);
  const answer = useAnswerAppRequest(code);
  const placeholder = usePlaceholderTiming(isPending);
  const heading = useRef<HTMLHeadingElement>(null);
  const waiting = request?.status === "waiting";
  const wasWaiting = useRef(false);
  // The buttons go away with the answer, so focus moves to what the page says now.
  useEffect(() => {
    if (wasWaiting.current && !waiting) heading.current?.focus();
    wasWaiting.current = waiting;
  }, [waiting]);

  if (isPending || placeholder.holding) {
    return (
      <PageFrame>
        <p role="status" className="sr-only">
          {placeholder.shown && "Loading"}
        </p>
        <div className={cn("flex w-full flex-col", !placeholder.shown && "invisible")}>
          <div className="nido-settings-page-title mt-3 text-center">
            <TextSkeleton length={30} prose />
          </div>
          <div className="text-ui-base mt-3 text-center">
            <TextSkeleton length={140} prose />
          </div>
          <div className="mt-7 flex flex-col gap-2">
            <BoxSkeleton className="rounded-control h-(--control-height)" />
            <BoxSkeleton className="rounded-control h-(--control-height)" />
          </div>
        </div>
      </PageFrame>
    );
  }
  if (!request) {
    return (
      <PageFrame>
        <LoadError
          className="mt-7 justify-center"
          subject="request"
          error={error}
          message={accessErrorReason(error)}
          onRetry={() => void refetch()}
        />
      </PageFrame>
    );
  }
  const { title, text } = requestText(request);
  const send = (allowed: boolean) => {
    if (!answer.isPending) answer.mutate(allowed);
  };
  return (
    <PageFrame>
      <h1
        ref={heading}
        tabIndex={-1}
        className="nido-settings-page-title mt-3 text-center wrap-anywhere outline-none"
      >
        {title}
      </h1>
      <p className="text-ui-base text-muted-foreground mt-3 text-center wrap-anywhere">{text}</p>
      {request.status === "allowed" && (
        <div className="mt-7 w-full">
          <MessagesToTry messages={CHANGE_MESSAGES} />
        </div>
      )}
      {waiting && (
        <div className="mt-7 flex w-full flex-col gap-2">
          <Button aria-disabled={answer.isPending} onClick={() => send(true)}>
            Allow
          </Button>
          <Button variant="outline" aria-disabled={answer.isPending} onClick={() => send(false)}>
            Deny
          </Button>
          {/* Reserve a line for errors so the buttons stay in place. */}
          <div className="text-ui-sm text-destructive-text min-h-5 text-center leading-5">
            {answer.error && <p role="alert">{changeErrorReason(answer.error)}</p>}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
