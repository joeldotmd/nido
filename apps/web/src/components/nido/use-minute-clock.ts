import { useEffect, useState } from "react";

const MINUTE_MS = 60_000;

/** Now, read again every `everyMs` while the component is shown. */
export function useClock(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Now, read again once a minute while the component is shown. */
export function useMinuteClock(): Date {
  return useClock(MINUTE_MS);
}
