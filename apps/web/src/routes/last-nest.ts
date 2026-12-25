import { isString, readStored, writeStored } from "@/lib/browser-storage";

const STORAGE_KEY = "nido.lastNest";

/** The ID of the Nest this browser opened last, which `/` opens again. */
export const readLastNest = () => readStored(STORAGE_KEY, isString);
export const rememberLastNest = (nestId: string) => writeStored(STORAGE_KEY, nestId);
