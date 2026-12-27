export type Slot = "morning" | "afternoon" | "evening";

const IST_TIMEZONE = "Asia/Kolkata";

const WEEKDAY_MAP: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

function getIstParts(date: Date): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return { year, month, day };
}

export function getIstDateString(offsetDays = 0, baseDate = new Date()): string {
  const { year, month, day } = getIstParts(baseDate);
  const utc = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getWeekdayFromDateString(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return -1;
  const utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return utc.getUTCDay();
}

export function diffDaysIst(targetDateStr: string, baseDate = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDateStr);
  if (!match) return null;
  const todayStr = getIstDateString(0, baseDate);
  const todayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayStr)!;
  const targetUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
  const todayUtc = Date.UTC(
    Number(todayMatch[1]),
    Number(todayMatch[2]) - 1,
    Number(todayMatch[3])
  );
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

export function getNearestValidOptions(
  baseDate = new Date()
): Array<{ date: string; dayOffset: number; weekdayName: string }> {
  const names = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  const options: Array<{ date: string; dayOffset: number; weekdayName: string }> = [];
  for (let offset = 0; offset <= 3; offset++) {
    const date = getIstDateString(offset, baseDate);
    const wd = getWeekdayFromDateString(date);
    if (wd !== 0) {
      options.push({ date, dayOffset: offset, weekdayName: names[wd] });
    }
  }
  return options;
}

export interface DateValidationResult {
  valid: boolean;
  date?: string;
  dayOffset?: number;
  reason?: "sunday" | "past" | "beyond_3_days" | "invalid_format";
  nearestValidOptions: Array<{ date: string; dayOffset: number; weekdayName: string }>;
}

export function validateReattemptDate(
  dateStr: string,
  baseDate = new Date()
): DateValidationResult {
  const nearestValidOptions = getNearestValidOptions(baseDate);
  const offset = diffDaysIst(dateStr, baseDate);
  if (offset === null) {
    return { valid: false, reason: "invalid_format", nearestValidOptions };
  }
  const weekday = getWeekdayFromDateString(dateStr);
  if (weekday === 0) {
    return {
      valid: false,
      date: dateStr,
      dayOffset: offset,
      reason: "sunday",
      nearestValidOptions,
    };
  }
  if (offset < 0) {
    return {
      valid: false,
      date: dateStr,
      dayOffset: offset,
      reason: "past",
      nearestValidOptions,
    };
  }
  if (offset > 3) {
    return {
      valid: false,
      date: dateStr,
      dayOffset: offset,
      reason: "beyond_3_days",
      nearestValidOptions,
    };
  }
  return {
    valid: true,
    date: dateStr,
    dayOffset: offset,
    nearestValidOptions,
  };
}

export function resolveWeekdayToDate(
  weekdayName: string,
  baseDate = new Date()
): string | null {
  const targetWd = WEEKDAY_MAP[weekdayName.trim().toLowerCase()];
  if (targetWd === undefined) return null;
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = getIstDateString(offset, baseDate);
    if (getWeekdayFromDateString(candidate) === targetWd) {
      return candidate;
    }
  }
  return null;
}

export function resolveCandidateDate(params: {
  dateOffset?: number | null;
  weekday?: string | null;
  explicitDate?: string | null;
  baseDate?: Date;
}): DateValidationResult | null {
  const baseDate = params.baseDate ?? new Date();
  if (params.explicitDate) {
    return validateReattemptDate(params.explicitDate, baseDate);
  }
  if (typeof params.dateOffset === "number" && !Number.isNaN(params.dateOffset)) {
    const dateStr = getIstDateString(params.dateOffset, baseDate);
    return validateReattemptDate(dateStr, baseDate);
  }
  if (params.weekday) {
    const dateStr = resolveWeekdayToDate(params.weekday, baseDate);
    if (dateStr) {
      return validateReattemptDate(dateStr, baseDate);
    }
  }
  return null;
}
