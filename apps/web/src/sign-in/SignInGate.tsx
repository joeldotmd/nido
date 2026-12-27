import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiConnection } from "@/api/api-connection";
import { AppearanceProvider } from "@/appearance/AppearanceProvider";
import { rememberedSize } from "@/appearance/remembered-size";
import { rememberedStyleTemplate } from "@/appearance/remembered-style-template";
import { rememberedTheme } from "@/appearance/remembered-theme";
import type { SignInProblem } from "./sign-in-api";
import { isSignInPath, sendLinkInAddress } from "./sign-in-link";
import { onSignedInElsewhere } from "./signed-in-elsewhere";
import { SignInPage } from "./SignInPage";
import { signInState, useSignInState } from "./sign-in-state";

function RememberedAppearance({ children }: { children: ReactNode }) {
  const [look] = useState(() => ({
    theme: rememberedTheme(),
    styleTemplate: rememberedStyleTemplate(),
    size: rememberedSize(),
  }));
  return <AppearanceProvider {...look}>{children}</AppearanceProvider>;
}

function SignInAddress() {
  const [answer] = useState(sendLinkInAddress);
  const [result, setResult] = useState<SignInProblem | null | "waiting">(answer ? "waiting" : null);
  useEffect(() => {
    void answer?.then((problem) => {
      if (problem === null) window.location.replace("/");
      else setResult(problem);
    });
  }, [answer]);
  if (result === "waiting") return null;
  return <SignInPage linkProblem={result} onSignedIn={() => window.location.replace("/")} />;
}

function signedInAgain() {
  signInState.signedIn();
  apiConnection.report("live");
}

const reload = () => window.location.reload();

function SignInAgain() {
  // A modal blocks interaction without unmounting editors that still have unsaved text.
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialogRef}
      aria-label="Sign in to Nido"
      onCancel={(event) => event.preventDefault()}
      // The browser lets a second Escape close it anyway.
      onClose={() => dialogRef.current?.showModal()}
      className="bg-canvas m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto border-0 p-0"
    >
      <SignInPage onSignedIn={signedInAgain} />
    </dialog>
  );
}

export function SignInGate({ children }: { children: ReactNode }) {
  const state = useSignInState();
  useEffect(() => {
    if (state === "lost") return onSignedInElsewhere(signedInAgain);
    if (state === "signed-out") return onSignedInElsewhere(reload);
  }, [state]);
  if (isSignInPath(window.location.pathname)) {
    return (
      <RememberedAppearance>
        <SignInAddress />
      </RememberedAppearance>
    );
  }
  if (state === "signed-out") {
    return (
      <RememberedAppearance>
        <SignInPage onSignedIn={reload} />
      </RememberedAppearance>
    );
  }
  return (
    <>
      {children}
      {state === "lost" && <SignInAgain />}
    </>
  );
}
