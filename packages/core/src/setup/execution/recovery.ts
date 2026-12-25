import { join } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { z } from "zod";
import { UuidV7Schema, type HomeMetadata } from "./metadata.js";

export const SetupTransactionSchema = z.object({
  version: z.literal(1),
  status: z.literal("executing"),
  startedAt: z.string(),
  nestSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  nestId: UuidV7Schema,
  projectIds: z.record(z.string(), UuidV7Schema),
});

export type SetupTransaction = z.infer<typeof SetupTransactionSchema>;

/**
 * A stopped run fits when the list has its Nest exactly, or has neither its slug nor its ID,
 * because setup can stop before it adds the Nest. The slug or the ID in another pairing belongs to
 * another Nest.
 */
export function transactionFitsHome(tx: SetupTransaction, home: HomeMetadata): boolean {
  const listed = home.nests.some(
    (nest) =>
      nest.id === tx.nestId && nest.slug === tx.nestSlug && nest.path === `nests/${tx.nestSlug}`,
  );
  const unlisted = !home.nests.some((nest) => nest.id === tx.nestId || nest.slug === tx.nestSlug);
  return listed || unlisted;
}

/**
 * Identify the pending Nest and transaction file so the user can finish or discard the earlier
 * setup.
 */
export function waitingTransactionMessage(
  tx: SetupTransaction,
  homePath: string,
  requestedSlug: string,
): string {
  const file = getTransactionPath(homePath);
  if (tx.nestSlug !== requestedSlug) {
    return `Unable to set up the Nest \`${requestedSlug}\`: a setup of the Nest \`${tx.nestSlug}\` didn't finish. Run \`nido setup\` with that name again, or delete \`${file}\`.`;
  }
  return `Unable to set up the Nest \`${requestedSlug}\`: an earlier setup of it didn't finish, and the Home's list now has its name or ID for another Nest. Delete \`${file}\`, then run \`nido setup\` again.`;
}

export function getTransactionPath(homePath: string): string {
  return join(homePath, ".nido", "setup-transaction.json");
}

export async function getNextBackupPath(fs: FileSystem, filePath: string): Promise<string> {
  const candidate1 = `${filePath}.bak`;
  const stat1 = await fs.stat(candidate1);
  if (!stat1) return candidate1;

  let counter = 1;
  while (true) {
    const candidateN = `${filePath}.bak.${counter}`;
    const statN = await fs.stat(candidateN);
    if (!statN) return candidateN;
    counter++;
  }
}

export async function loadSetupTransaction(
  fs: FileSystem,
  homePath: string,
): Promise<SetupTransaction | null> {
  const txPath = getTransactionPath(homePath);
  const st = await fs.stat(txPath);
  if (!st) return null;

  const raw = await fs.readText(txPath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Malformed transaction JSON at "${txPath}"`);
  }

  const result = SetupTransactionSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Invalid setup transaction schema at "${txPath}": ${result.error.message}`);
  }

  return result.data;
}

export async function saveSetupTransaction(
  fs: FileSystem,
  homePath: string,
  tx: SetupTransaction,
): Promise<void> {
  const txPath = getTransactionPath(homePath);
  const dotNido = join(homePath, ".nido");
  await fs.mkdir(dotNido);
  await fs.writeText(txPath, JSON.stringify(tx, null, 2));
}

export async function removeSetupTransaction(fs: FileSystem, homePath: string): Promise<void> {
  const txPath = getTransactionPath(homePath);
  await fs.remove(txPath);
}
