import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button, Input, Label } from "@nido/ui";
import { NidoLogo } from "@/components/nido/NidoLogo";
import { InlineCode } from "@/components/nido/code/InlineCode";
import { sendSignIn, type SignInProblem } from "./sign-in-api";

const PROBLEM_TEXT: Record<SignInProblem["kind"], string> = {
  "wrong-link": "The link didn't work. Get a new code below.",
  "wrong-code": "That code didn't work. Please try again.",
  "too-many-tries": "Too many tries. Try again in 1 minute.",
  "refused-address": "Address blocked for sign-in.",
  unavailable: "Sign-in couldn't be confirmed.",
};

type SignInPageProps = {
  linkProblem?: SignInProblem | null;
  onSignedIn: () => void;
  /** Sends a code; stories and tests give their own. */
  send?: (proof: { code: string }) => Promise<SignInProblem | null>;
};

export function SignInPage({ linkProblem = null, onSignedIn, send = sendSignIn }: SignInPageProps) {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState(linkProblem);
  const [sending, setSending] = useState(false);
  const [helpOpen, setHelpOpen] = useState(linkProblem?.kind === "wrong-link");
  const fieldRef = useRef<HTMLInputElement>(null);
  const [fieldId, problemId, helpId] = [useId(), useId(), useId()];

  const waitSeconds = problem?.kind === "too-many-tries" ? problem.retryAfterSeconds : null;
  const waiting = waitSeconds !== null;
  useEffect(() => {
    if (waitSeconds === null) return;
    const timer = setTimeout(() => setProblem(null), waitSeconds * 1000);
    return () => clearTimeout(timer);
  }, [waitSeconds]);
  useEffect(() => {
    if (!waiting) fieldRef.current?.focus();
  }, [waiting]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || waiting) return;
    if (code.trim() === "") return fieldRef.current?.focus();
    setSending(true);
    const next = await send({ code });
    setSending(false);
    if (next === null) return onSignedIn();
    setProblem(next);
    fieldRef.current?.focus();
  }

  return (
    <main className="bg-canvas text-foreground min-h-app grid place-items-center px-6 py-12 max-sm:px-5 max-sm:py-10">
      <div className="flex w-full max-w-[19rem] flex-col items-center">
        <NidoLogo size={48} decorative />
        <h1 className="nido-page-title mt-3 text-center">Sign in to Nido</h1>
        <form onSubmit={submit} className="mt-7 flex w-full flex-col gap-2" noValidate>
          <Label htmlFor={fieldId} className="sr-only">
            8-character code
          </Label>
          <Input
            ref={fieldRef}
            id={fieldId}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="Enter your code"
            disabled={waiting}
            aria-invalid={problem?.kind === "wrong-code" || waiting || undefined}
            aria-describedby={problem ? problemId : undefined}
            autoCapitalize="characters"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            maxLength={40}
            className="text-center font-mono tracking-[0.18em] uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case"
          />
          <Button type="submit" disabled={waiting}>
            Sign in
          </Button>
          {/* Reserve a line for errors so the Sign in button stays in place. */}
          <div className="text-ui-sm text-destructive-text min-h-5 text-center leading-5">
            {problem && (
              <p id={problemId} role="alert">
                {PROBLEM_TEXT[problem.kind]}
              </p>
            )}
          </div>
        </form>
        <Button
          variant="link"
          size="sm"
          className="mt-1"
          aria-expanded={helpOpen}
          aria-controls={helpId}
          onClick={() => setHelpOpen(!helpOpen)}
        >
          Need a code?
        </Button>
        <div
          id={helpId}
          hidden={!helpOpen}
          className="border-border text-ui-sm mt-3 w-full border-t pt-4 text-left"
        >
          <p className="font-semibold">On any device you're signed in</p>
          <p className="text-muted-foreground mb-3">Open Settings › Devices › Add a device.</p>
          <p className="font-semibold">On the computer</p>
          <p className="text-muted-foreground">
            Open the terminal and enter <InlineCode>nido web pair</InlineCode>.
          </p>
        </div>
      </div>
    </main>
  );
}
