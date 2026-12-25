import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { isStringArray, readStored, writeStored } from "./browser-storage";

/**
 * Read once on first render and written on every change. Stored entries that fail `isEntry` are
 * dropped, then `adjust` may change what was read. `setHas` adds or removes one entry.
 */
export function useStoredSet<T extends string>(
  key: string,
  isEntry: (value: unknown) => value is T,
  adjust?: (stored: Set<T>) => void,
): [
  values: Set<T>,
  setValues: Dispatch<SetStateAction<Set<T>>>,
  setHas: (value: T, present: boolean) => void,
] {
  const [values, setValues] = useState(() => {
    const stored = new Set((readStored(key, isStringArray) ?? []).filter(isEntry));
    adjust?.(stored);
    return stored;
  });

  useEffect(() => writeStored(key, [...values]), [key, values]);

  const setHas = useCallback((value: T, present: boolean) => {
    setValues((current) => {
      if (current.has(value) === present) return current;
      const next = new Set(current);
      if (present) next.add(value);
      else next.delete(value);
      return next;
    });
  }, []);

  return [values, setValues, setHas];
}
