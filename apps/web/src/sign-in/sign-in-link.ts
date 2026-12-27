import { sendSignIn, type SignInProblem } from "./sign-in-api";

const SIGN_IN_PATH = "/signin";

export const isSignInPath = (pathname: string) => pathname.replace(/\/$/, "") === SIGN_IN_PATH;

// React can run the initializer twice. Reuse the first request after clearing the fragment.
let sent: Promise<SignInProblem | null> | null = null;

export function sendLinkInAddress(): Promise<SignInProblem | null> | null {
  const link = window.location.hash.slice(1);
  if (link) {
    window.history.replaceState(null, "", SIGN_IN_PATH);
    sent = sendSignIn({ link });
  }
  return sent;
}
