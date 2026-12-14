// Today's meal for the Home page. Pure: no DOM, no storage, no clock of its own (the caller passes the date).
//
// The week plan (lib/plan.mjs) puts meals on weekdays or on "any day". The Home card shows one meal:
// the first one planned for today; with none, the first "any day" meal; with neither, nothing.
import { DAYS, normalizePlan, planRecipes } from './plan.mjs';

/** The plan's day id ('mon' … 'sun', Monday first) for a Date, by the clock of the browser (local time). */
export function dayOf(date = new Date()) {
  return DAYS[(date.getDay() + 6) % 7];
}

/**
 * Milliseconds from `date` to the next local midnight, when dayOf() changes. Where the clocks change a day lasts 23 or
 * 25 hours, and this counts the real time. At midnight itself it is a whole day. NaN for a broken date.
 */
export function msUntilMidnight(date = new Date()) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return next.getTime() - date.getTime();
}

/** Whether a recipe has a step to cook from (a partial recipe may have none). */
export const hasSteps = (recipe) => (recipe?.components ?? []).some((c) => (c.steps ?? []).length > 0);

/**
 * Pick the meal for the Today card.
 * Returns null when the plan has nothing for today and nothing for any day, otherwise
 * { recipe, day, fromAnyDay, more }: `day` is today's id; `fromAnyDay` is true when the meal comes from the
 * "any day" slot; `more` counts the other meals in the same slot (today's, or any day's).
 * Plan items whose recipe is not in `recipes` are skipped.
 */
export function pickToday(plan, recipes, day) {
  const items = planRecipes(normalizePlan(plan), recipes);
  const today = items.filter((it) => it.day === day);
  if (today.length) return { recipe: today[0].recipe, day, fromAnyDay: false, more: today.length - 1 };
  const any = items.filter((it) => it.day === null);
  if (any.length) return { recipe: any[0].recipe, day, fromAnyDay: true, more: any.length - 1 };
  return null;
}
