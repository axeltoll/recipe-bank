// Small text helpers shared by the dashboard and its tests. DOM-free.

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape a value for use in HTML text or a quoted attribute. null and undefined become ''. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

/**
 * A URL that is safe to put in an href or src: an absolute http: or https: URL, returned in the
 * form the browser will use (scheme and host lowercased, surrounding spaces, tabs and newlines
 * removed). Anything else (javascript:, data:, vbscript:, relative or broken text, non-strings)
 * gives null, so the caller can render plain text instead of a link. The result still needs esc().
 * Recipe files, packs, queue entries and oEmbed titles come from third parties: route every link
 * from them through here. site/js/showcase-core.js has the same function for the website.
 */
export function safeUrl(value) {
  if (typeof value !== 'string') return null;
  let u;
  try {
    u = new URL(value.trim());
  } catch {
    return null;
  }
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
}

/** Seconds → "m:ss", or "h:mm:ss" from an hour on (as the editor writes a time). Negative or non-numeric input reads as 0:00. */
export function mmss(t) {
  const s = Number.isFinite(t) && t > 0 ? Math.floor(t) : 0;
  const ss = String(s % 60).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${ss}`;
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${ss}`;
}

/** "1 recipe", "2 recipes", "2 matches". */
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** The top bar line: the queue part appears only when a video is waiting. */
export const statsLine = (recipes, queued) =>
  queued > 0 ? `${plural(recipes, 'recipe')} · ${queued} in the queue` : plural(recipes, 'recipe');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// A whole date, or a date with an ISO time after it; nothing else may follow.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))?)?$/;
// Highest hour, minute, second, offset hour and offset minute (groups 4 to 8). Missing parts are fine.
const TIME_MAX = [23, 59, 59, 23, 59];

/**
 * "2026-02-11" (or an ISO timestamp) → "11 Feb 2026". Anything else is returned as text, unchanged,
 * so a malformed date is shown rather than hidden. No Intl: the output is the same everywhere.
 */
export function formatDate(iso) {
  const text = String(iso ?? '');
  const m = ISO_DATE.exec(text);
  const month = m && MONTHS[Number(m[2]) - 1];
  if (!month) return text;
  if (TIME_MAX.some((max, i) => m[i + 4] != null && Number(m[i + 4]) > max)) return text;
  const year = Number(m[1]);
  const day = Number(m[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (day < 1 || day > (m[2] === '02' ? (leap ? 29 : 28) : DAYS[Number(m[2]) - 1])) return text;
  return `${day} ${month} ${m[1]}`;
}

// ---------- durations stated in a step (kitchen timers) ----------

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
// A figure is matched whole, whatever its form: digits and fractions with points, commas or slashes between them. A
// mixed number has a space or a dash inside: "1-1/2", "1–1/2" and "1—½" are one and a half, not a range down to a half
// ("0-1/2" is a range). quantity() then takes the forms it knows and refuses the rest ("1,5", ".5", "1/2/3", "1-0/2"):
// nothing is guessed. TOO_LONG stands for a digit of a run that is too long to be a time.
const TOO_LONG = '\uE000';
const CHAR = `[\\d½¼¾${TOO_LONG}]`;
const RUN = String.raw`(?:(?<![a-z\d½¼¾])\.)?${CHAR}+(?:[.,/]+${CHAR}+)*`;
const MIXED = String.raw`(?:\d+\s+|[1-9]\d*[-–—])(?:\d+\/\d+|[½¼¾])(?![.,/]?${CHAR})`;
const FIGURE = `(?:${MIXED}|${RUN})`;
// A match never starts inside a figure ("1//2"), at the fraction of a mixed number ("1-2 1/2-3 hours"), nor at the end of
// a range whose start did not fit ("8-10-12 minutes") or that has more than one dash or "to" ("1--2 minutes", "1 to - 2 minutes"): that timer would ring at the wrong time. A point after a word is a
// full stop ("well.5 minutes later"). The first part, "a figure starts here", keeps a long run of signs or spaces fast.
const FIGURE_START = String.raw`(?=\.?${CHAR})(?<!${CHAR}[.,/]*|(?:^|[^a-z])\.|${CHAR}(?:[\s–—-]|to)*(?:[-–—]|to)\s*)(?!(?<=${CHAR}\s+)(?:\d+\/\d|[½¼¾]))`;
// "5 more minutes", "5–7 extra minutes": a word like these may stand between the figure and the unit.
const DURATION = new RegExp(
  String.raw`${FIGURE_START}(${FIGURE})(?:\s*(?:-to-|-|–|—|to)\s*(${FIGURE}))?[\s-]*(?:(?:more|extra|further|additional)\s+)?(hours?|hrs?|minutes?|mins?|seconds?|secs?)(?![a-z])`,
  'gi',
);
// Largest first: "1 hour 30 minutes" is one duration only when the units go down.
const UNITS = [
  { first: 'h', seconds: 3600, short: 'h' },
  { first: 'm', seconds: 60, short: 'min' },
  { first: 's', seconds: 1, short: 'sec' },
];
// "1 hr 30": a bare number of two digits, 01 to 59, right after whole hours is minutes. One digit is more likely the next
// step of a list ("1 hour 2. Bake") or a count ("every 1 hour 2 or 3 times"). Bare: on the same line, and the line or clause ends
// there, or goes on with a word that cannot be what the number counts. So not "1 hour 30 meatballs", "1 hr 350F",
// "1 hr 30°", "1 hr 30-40" or "every 1 hour 10 or 12 times".
const BARE_MINUTES = /^[^\S\r\n]+(0[1-9]|[1-5]\d)(?=\s*(?:$|[;:!?)\]]|[.,](?!\d))|[^\S\r\n]*[\r\n]|\s+(?:until|till|at(?!\s+a\s+time)|or(?!\s+\d)|in|on|then|and|with|for|if|while|before|total|covered|uncovered)(?![a-z]))/i;
const DAY = 86400;

/** "10", "1.5", "1/2", "1 1/2", "1-1/2" (any dash), "1½", "1 ½", "1-½", "½" → a number; NaN for any other form. */
function quantity(text) {
  const s = text.trim().replace(/^(\d+)(?:\s+|[-–—])(?=[½¼¾]$)/, '$1');
  if (Object.hasOwn(FRACTIONS, s)) return FRACTIONS[s];
  const mixed = /^(\d+)(\s+|[-–—])(\d+)\/(\d+)$/.exec(s);
  if (mixed) {
    const [, whole, dash, top, bottom] = mixed;
    // After a dash only a fraction between 0 and 1 makes a mixed number: "1–3/2" and "1-0/2" are neither that nor a range.
    if (!Number(bottom) || (dash.trim() && (!Number(top) || Number(top) >= Number(bottom)))) return NaN;
    return Number(whole) + Number(top) / Number(bottom);
  }
  const fraction = /^(\d+)\/(\d+)$/.exec(s);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : NaN;
  if (/^\d+[½¼¾]$/.test(s)) return Number(s.slice(0, -1)) + FRACTIONS[s.slice(-1)];
  return /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/**
 * The durations a step states in figures, in reading order: [{ seconds, label }].
 * "Simmer for 10 minutes" → [{ seconds: 600, label: '10 min' }], and "cook 5 more minutes" too. A range
 * ("3-4 mins") runs for its lower bound, so the cook looks early, and keeps both figures in the label
 * ("3–4 min"); a range that runs downwards gives no timer. "1 hour 30 minutes" is one duration, and so is
 * "1 hr 30" (BARE_MINUTES). Durations in words ("half an hour", "a few minutes") are left alone: nothing is guessed.
 * Anything under 5 seconds or over a day is ignored, and at most `limit` are returned. A range counts when
 * its upper bound is in that span, and then runs for at least 5 seconds ("0–10 min" → 5 s).
 */
export function durations(value, limit = 3) {
  if (typeof value !== 'string') return [];
  // DURATION tries a run of digits again from each digit in it, so a long run (a hostile pack) would hang the page.
  // No figure that long is a duration: blank it out, at the same length.
  const text = value.replace(/\d{13,}/g, (run) => TOO_LONG.repeat(run.length));
  const found = [];
  const matches = [...text.matchAll(DURATION)];
  for (const [i, m] of matches.entries()) {
    const rank = UNITS.findIndex((u) => m[3].toLowerCase().startsWith(u.first));
    const unit = UNITS[rank];
    const seconds = Math.round(quantity(m[1]) * unit.seconds);
    const upper = m[2] ? Math.round(quantity(m[2]) * unit.seconds) : seconds;
    if (!Number.isFinite(seconds) || !Number.isFinite(upper)) continue;
    if (upper < seconds) continue; // a range never runs downwards ("10–5 minutes"): no timer, nothing guessed
    // A mixed number is written with a space ("1–1/2" → "1 1/2"), so its label never reads like a range.
    const figure = (s) => s.trim().replace(/^(\d+)[-–—](?=\d+\/\d+$|[½¼¾]$)/, '$1 ').replace(/\s+/g, ' ');
    const label = `${figure(m[1])}${m[2] ? `–${figure(m[2])}` : ''} ${unit.short}`;
    const range = Boolean(m[2]);
    const prev = found.at(-1);
    const joins = prev && !prev.range && !range && prev.rank < rank
      && /^\s*(?:,\s*)?(?:and\s*)?$/i.test(text.slice(prev.end, m.index));
    if (joins) {
      prev.seconds += seconds;
      prev.label += ` ${label}`;
      prev.rank = rank;
      prev.end = m.index + m[0].length;
    } else {
      const timer = range ? Math.min(upper, Math.max(seconds, 5)) : seconds;
      const entry = { seconds: timer, upper, label, rank, range, end: m.index + m[0].length };
      const bare = rank === 0 && /^\d+$/.test(m[1]) && !range ? BARE_MINUTES.exec(text.slice(entry.end)) : null;
      // The number may have its own unit on the next line ("1 hr 30", then "seconds"): the next match has it then.
      const own = bare && matches[i + 1]?.index < entry.end + bare[0].length;
      if (bare && !own && entry.seconds + Number(bare[1]) * 60 <= DAY) {
        entry.seconds += Number(bare[1]) * 60;
        entry.label += ` ${Number(bare[1])} min`;
        entry.rank = 1;
        entry.end += bare[0].length;
      }
      found.push(entry);
    }
  }
  return found
    .filter((d) => {
      const longest = d.range ? d.upper : d.seconds;
      return longest >= 5 && longest <= DAY;
    })
    .slice(0, limit)
    .map(({ seconds, label }) => ({ seconds, label }));
}

/** Where an amount comes from (`basis`), in full and in the short words shown beside an amount. */
export const BASIS_LABEL = Object.freeze({
  'on-screen': 'shown on screen',
  spoken: 'said in the video',
  description: 'from the video description',
  unstated: 'amount not given',
});
export const BASIS_SHORT = Object.freeze({ 'on-screen': 'on screen', spoken: 'spoken', description: 'description' });
