/** A time and a duration: shown, and as screen readers read them. */
export type TimeReadout = { text: string; spoken: string };

const whole = (seconds: number) =>
  Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;

/**
 * "1:05", or "1:02:05" from an hour on. `withHours` shows the hours even when there are none, so a
 * time lines up with an hour-long duration.
 */
export function clockTime(seconds: number, withHours = false): string {
  const total = whole(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 || withHours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"}`;

/** A time in words: "1 minute 5 seconds", "1 hour", or "0 seconds". */
export function spokenTime(seconds: number): string {
  const total = whole(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const parts = [
    hours > 0 && unit(hours, "hour"),
    minutes > 0 && unit(minutes, "minute"),
    rest > 0 && unit(rest, "second"),
  ].filter((part) => part !== false);
  return parts.length > 0 ? parts.join(" ") : "0 seconds";
}

/**
 * "1:05 / 3:00", read to screen readers as "1 minute 5 seconds of 3 minutes". Only the time while
 * the duration isn't known.
 */
export function timeReadout(current: number, duration: number): TimeReadout {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { text: clockTime(current), spoken: spokenTime(current) };
  }
  const hours = whole(duration) >= 3600;
  return {
    text: `${clockTime(current, hours)} / ${clockTime(duration)}`,
    spoken: `${spokenTime(current)} of ${spokenTime(duration)}`,
  };
}

/**
 * Where a seek to `time` lands: within the file, or anywhere from its start while its length isn't
 * known, as in a stream. Null when there's nowhere to go, such as a share of an unknown length.
 */
export function seekTarget(time: number, duration: number): number | null {
  if (Number.isNaN(time)) return null;
  const target = Math.max(0, time);
  if (Number.isFinite(duration) && duration > 0) return Math.min(duration, target);
  return Number.isFinite(target) ? target : null;
}
