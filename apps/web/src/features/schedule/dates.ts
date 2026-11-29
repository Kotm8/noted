export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function weekDays(day: string): string[] {
  const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => addDays(day, index - weekday));
}
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
const zoneParts = new Map<string, { date: string; minute: number }>();

export function zonedParts(value: string | number, timezone: string) {
  const timestamp = new Date(value).getTime();
  const key = `${timezone}:${Math.floor(timestamp / 60000)}`;
  const cached = zoneParts.get(key);
  if (cached) return cached;
  let formatter = zoneFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    if (zoneFormatters.size >= 32) zoneFormatters.clear();
    zoneFormatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(new Date(timestamp));
  const part = (type: string) =>
    parts.find((item) => item.type === type)!.value;
  const result = {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minute: Number(part("hour")) * 60 + Number(part("minute")),
  };
  if (zoneParts.size >= 4096) zoneParts.clear();
  zoneParts.set(key, result);
  return result;
}
export function wallTime(
  day: string,
  minute: number,
  timezone: string,
): string {
  const target = new Date(`${day}T00:00:00Z`).getTime() + minute * 60000;
  let guess = target;
  for (let index = 0; index < 4; index++) {
    const local = zonedParts(guess, timezone);
    const represented =
      Date.parse(`${local.date}T00:00:00Z`) + local.minute * 60000;
    const delta = target - represented;
    if (!delta) return new Date(guess).toISOString();
    guess += delta;
  }
  throw new Error("This time does not exist in the selected timezone.");
}
export function defaultPlanTimes(timezone: string, now = Date.now()) {
  const { minute } = zonedParts(now, timezone);
  const start = Math.min(1425, Math.round(minute / 15) * 15);
  return { start_minute: start, end_minute: Math.min(1440, start + 60) };
}
export function habitDay(now: number, timezone: string, cutoff = 0) {
  const date = zonedParts(now, timezone).date;
  if (!cutoff) return date;
  const previous = addDays(date, -1);
  const noon = Date.parse(`${previous}T12:00:00Z`);
  const previousOffset = noon - Date.parse(wallTime(previous, 720, timezone));
  const withPreviousOffset =
    Date.parse(`${date}T00:00:00Z`) + cutoff * 60_000 - previousOffset;
  try {
    const boundary = Date.parse(wallTime(date, cutoff, timezone));
    const earlier = zonedParts(withPreviousOffset, timezone);
    return now <
      (earlier.date === date && earlier.minute === cutoff
        ? Math.min(boundary, withPreviousOffset)
        : boundary)
      ? previous
      : date;
  } catch {
    return now < withPreviousOffset ? previous : date;
  }
}
export function dayLabel(
  day: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
  },
): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    ...options,
    timeZone: "UTC",
  });
}
export function minuteLabel(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}
export function duration(seconds: number): string {
  const minute = Math.max(0, Math.floor(seconds / 60));
  return minute < 60
    ? `${minute}m`
    : `${Math.floor(minute / 60)}h${minute % 60 ? ` ${minute % 60}m` : ""}`;
}

export function dateRangeLabel(
  first: string,
  last: string,
  month: "short" | "long" = "long",
): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month,
    year: "numeric",
    timeZone: "UTC",
  }).formatRange(new Date(`${first}T12:00:00Z`), new Date(`${last}T12:00:00Z`));
}

/** Accepts 9, 09, 930, 0930, 9:30, 9.30 and 24:00. */
export function parseTime(text: string): number | null {
  const value = text.trim().replace(/[.\s]/, ":");
  const separated = /^(\d{1,2}):(\d{1,2})$/.exec(value);
  let hour: number;
  let minute: number;
  if (separated) {
    hour = Number(separated[1]);
    minute = Number(separated[2]) * (separated[2].length === 1 ? 10 : 1);
  } else if (/^\d{1,4}$/.test(value)) {
    hour = Number(value.length <= 2 ? value : value.slice(0, -2));
    minute = value.length <= 2 ? 0 : Number(value.slice(-2));
  } else return null;
  if (hour === 24 && minute === 0) return 1440;
  return hour > 23 || minute > 59 ? null : hour * 60 + minute;
}

/** Moves to the next or previous whole step, so 09:07 one step later is 09:15. */
export function stepTime(minute: number, direction: 1 | -1, size: number) {
  return direction > 0
    ? Math.floor(minute / size) * size + size
    : Math.ceil(minute / size) * size - size;
}
