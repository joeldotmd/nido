import {
  accessStateFolder,
  checkHomeOwner,
  createPairing,
  createSecret,
  hasSignedInBrowser,
  lastSignInAddress,
  proveProgramKey,
  requireHomePath,
  type NidoCopy,
} from "@nido/core";
import { accent, command, danger, heading, secondary } from "../ui/style.js";
import { linkQrCode } from "./link-qr-code.js";
import { webPortChoices } from "./web-plan.js";

export const NO_BROWSER_LINE = () =>
  `No browser is signed in. Run \`${command("nido web pair")}\` to add one.`;

const OTHER_SIGN_INS =
  "the Web app may be using a different copy of Nido, account, or Home. Check that they match. If you just updated, restart the Web app and run `nido web pair` again.";

export type WebPairOptions = { port?: string };

export type WebPairDeps = {
  env: NodeJS.ProcessEnv;
  copy(): Promise<NidoCopy>;
  isTerminal: boolean;
  callerId: number | null;
  trustedHosts(copy: NidoCopy): string[] | Promise<string[]>;
  /** Return null if the health check fails. Older versions can reply without a proof. */
  askNido(port: number, challenge: string): Promise<{ proof: string | null } | null>;
  /** Terminal width in characters, if known. */
  columns: number | undefined;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
};

export async function noBrowserLine(
  homePath: string,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const folder = accessStateFolder(homePath, { env });
  if (!folder) return null;
  const signedIn = await hasSignedInBrowser(folder).catch(() => true);
  return signedIn ? null : NO_BROWSER_LINE();
}

export async function runWebPair(options: WebPairOptions, deps: WebPairDeps): Promise<void> {
  const refuse = (reason: string) => {
    const line = reason.startsWith("Unable to") ? reason : `Unable to add a browser: ${reason}`;
    deps.printError(danger(line));
    deps.setExitCode(1);
  };
  try {
    if (!deps.isTerminal) return refuse("run `nido web pair` in a terminal.");
    const homePath = await requireHomePath({ env: deps.env });
    const owner = await checkHomeOwner({ homePath, callerId: deps.callerId });
    if (owner.kind !== "allowed") {
      return refuse("run `nido web pair` as the account that owns this Home.");
    }
    const folder = accessStateFolder(homePath, { env: deps.env });
    if (!folder)
      return refuse(
        "no state folder for sign-ins. Set `HOME` on macOS or Linux, or `LOCALAPPDATA` on Windows.",
      );

    const copy = await deps.copy();
    const choices = webPortChoices(copy.installed, options.port, deps.env);
    if ("problem" in choices) {
      deps.printError(danger(choices.problem));
      deps.setExitCode(1);
      return;
    }
    const found = await findNido(choices.ports, folder, deps.askNido);
    if (found === "other-sign-ins") return refuse(OTHER_SIGN_INS);
    if (found === null) {
      return refuse(
        copy.installed
          ? "the Web app didn't respond. Run `nido web restart` if the service is installed, or start `nido web` in another terminal."
          : "the Web app didn't respond. Start `nido web` in another terminal.",
      );
    }

    const address =
      (options.port === undefined && (await outsideAddress(folder, copy, deps))) ||
      `http://127.0.0.1:${found}`;
    const pairing = await createPairing(folder);
    // The browser leaves the fragment out of the initial request and the tunnel's access log.
    const link = `${address}/signin#${pairing.link}`;
    const qrCode = linkQrCode(link, deps.columns);
    if (qrCode) {
      deps.print("");
      deps.print(qrCode);
      deps.print("");
    }
    deps.print(qrCode ? "Scan the QR code or open the link below" : "Open the link below");
    deps.print(accent(link));
    deps.print("");
    deps.print("Enter this code if prompted");
    deps.print(heading(pairing.code));
    deps.print("");
    deps.print(secondary("One-time use. Expires in 10 minutes."));
  } catch (error) {
    refuse(error instanceof Error ? error.message : String(error));
  }
}

/** A Web app can answer the health check but use a different sign-in folder. */
async function findNido(
  ports: readonly number[],
  folder: string,
  askNido: WebPairDeps["askNido"],
): Promise<number | "other-sign-ins" | null> {
  let answered = false;
  for (const port of ports) {
    const challenge = createSecret();
    const answer = await askNido(port, challenge);
    if (!answer) continue;
    if (answer.proof === (await proveProgramKey(folder, challenge))) return port;
    answered = true;
  }
  return answered ? "other-sign-ins" : null;
}

async function outsideAddress(
  folder: string,
  copy: NidoCopy,
  deps: Pick<WebPairDeps, "trustedHosts">,
): Promise<string | null> {
  const trusted = await deps.trustedHosts(copy);
  const last = copy.installed ? await lastSignInAddress(folder, trusted) : null;
  const named = trusted.find((host) => !host.startsWith("."));
  return last ?? (named === undefined ? null : `https://${named}`);
}
