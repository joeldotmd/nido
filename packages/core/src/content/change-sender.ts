import { z } from "zod";

/** Every sender acts for the Home's owner. Programs share one API key. */
export type ChangeSender =
  | {
      kind: "browser";
      /** The session ID from the sign-in record. Never store the cookie here. */
      session: string;
      /** Browser name at sign-in, such as "Safari on iPhone". */
      browser: string;
    }
  | { kind: "nido-program" }
  | {
      kind: "connection";
      /** The app's ID in the connected apps list. */
      id: string;
      /** Save the app's name at the time of the request in case the user removes it later. */
      name: string;
    };

/**
 * A synced Nest may contain sender kinds from a newer version. Keep all their fields when
 * rewriting a trash record or finishing an interrupted move. Only a missing or malformed
 * sender reads as null.
 */
export const RecordedSenderSchema = z.looseObject({ kind: z.string() }).nullable().catch(null);
