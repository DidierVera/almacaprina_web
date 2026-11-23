// Pure delivery-date logic (no DOM, no network). Mirrored by next_delivery_date() in supabase/schema.sql.
import { addDays, bogotaNow, mondayOf, weekday } from './format.js';

/** Weekdays (0-6) with delivery in the week starting on `monday`. */
export function daysForWeek(monday, schedule) {
  return schedule.weeks?.[monday] ?? schedule.defaultDays;
}

export function isDeliveryDate(iso, schedule) {
  if (schedule.blocked?.includes(iso)) return false;
  if (schedule.extra?.includes(iso)) return true;
  return daysForWeek(mondayOf(iso), schedule).includes(weekday(iso));
}

/**
 * First delivery date STRICTLY after the order day (never the same day).
 * If a cutoff hour is set and has passed, the order counts as next day's.
 */
export function nextDeliveryDate(schedule, now = new Date()) {
  const { iso, hour } = bogotaNow(now);
  const start = schedule.cutoffHour != null && hour >= schedule.cutoffHour ? addDays(iso, 1) : iso;
  for (let i = 1; i <= 60; i++) {
    const candidate = addDays(start, i);
    if (isDeliveryDate(candidate, schedule)) return candidate;
  }
  return null;
}

/** Next `count` delivery dates (for the "when does it arrive?" section). */
export function upcomingDeliveryDates(schedule, count = 3, now = new Date()) {
  const dates = [];
  let cursor = bogotaNow(now).iso;
  for (let i = 0; i < 90 && dates.length < count; i++) {
    cursor = addDays(cursor, 1);
    if (isDeliveryDate(cursor, schedule)) dates.push(cursor);
  }
  return dates;
}

/**
 * Dates the customer can choose from: every delivery date from the first possible one
 * up to `chooseWeeks` weeks from today (default 3). Mirrored by is_valid_delivery_date() in the database.
 */
export function chooseableDeliveryDates(schedule, now = new Date()) {
  const first = nextDeliveryDate(schedule, now);
  if (!first) return [];
  const weeks = Math.min(Math.max(Number(schedule.chooseWeeks) || 3, 1), 6);
  const end = addDays(bogotaNow(now).iso, weeks * 7);
  const dates = [];
  for (let d = first; d <= end; d = addDays(d, 1)) if (isDeliveryDate(d, schedule)) dates.push(d);
  return dates;
}

/** A route as a schedule: its own days plus the general cutoff hour and choose-weeks. */
export function routeSchedule(route, schedule) {
  return { ...route, cutoffHour: schedule.cutoffHour ?? null, chooseWeeks: schedule.chooseWeeks };
}
