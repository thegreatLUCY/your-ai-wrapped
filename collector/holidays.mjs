// holidayName(dateISO) -> string | null
// Named days first (fixed dates, then computed US/Western dates), then "Friday the 13th",
// then the lower-priority weekend fallbacks "a Saturday" / "a Sunday". Pure, no I/O.

const FIXED = new Map([
  ['01-01', "New Year's Day"],
  ['02-14', "Valentine's Day"],
  ['03-14', 'Pi Day'],
  ['04-01', "April Fools' Day"],
  ['05-01', "International Workers' Day"],
  ['05-04', 'Star Wars Day'],
  ['07-04', 'Independence Day (US)'],
  ['10-31', 'Halloween'],
  ['11-11', 'Veterans Day'],
  ['12-24', 'Christmas Eve'],
  ['12-25', 'Christmas Day'],
  ['12-26', 'Boxing Day'],
  ['12-31', "New Year's Eve"],
]);

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const DAY = 86400000;

function addDays(isoDate, n) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Nth weekday of a month (wd: 0=Sunday .. 6=Saturday, n: 1-based).
function nthWeekday(y, month, wd, n) {
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  const day = 1 + ((wd - first + 7) % 7) + (n - 1) * 7;
  return iso(y, month, day);
}

// Last weekday of a month.
function lastWeekday(y, month, wd) {
  const lastDay = new Date(Date.UTC(y, month, 0)).getUTCDate();
  const lw = new Date(Date.UTC(y, month - 1, lastDay)).getUTCDay();
  return iso(y, month, lastDay - ((lw - wd + 7) % 7));
}

// Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
function easterSunday(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

const movableCache = new Map();

// Computed holidays for one year: Map(iso -> name).
function movableFor(y) {
  if (movableCache.has(y)) return movableCache.get(y);
  const thanksgiving = nthWeekday(y, 11, 4, 4);
  const map = new Map([
    [nthWeekday(y, 1, 1, 3), 'Martin Luther King Jr. Day'],
    [nthWeekday(y, 2, 1, 3), "Presidents' Day"],
    [nthWeekday(y, 5, 0, 2), "Mother's Day (US)"],
    [lastWeekday(y, 5, 1), 'Memorial Day'],
    [nthWeekday(y, 6, 0, 3), "Father's Day (US)"],
    [nthWeekday(y, 9, 1, 1), 'Labor Day (US)'],
    [thanksgiving, 'Thanksgiving (US)'],
    [addDays(thanksgiving, 1), 'Black Friday'],
    [addDays(easterSunday(y), -2), 'Good Friday'],
    [easterSunday(y), 'Easter Sunday'],
  ]);
  movableCache.set(y, map);
  return map;
}

export function holidayName(dateISO) {
  if (typeof dateISO !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return null;
  const [y, m, d] = dateISO.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;

  const mmdd = dateISO.slice(5);
  if (mmdd === '02-29') return 'Leap Day';
  if (FIXED.has(mmdd)) return FIXED.get(mmdd);

  const movable = movableFor(y).get(dateISO);
  if (movable) return movable;

  const wd = t.getUTCDay();
  if (wd === 5 && d === 13) return 'Friday the 13th';
  if (wd === 6) return 'a Saturday';
  if (wd === 0) return 'a Sunday';
  return null;
}

// Exported for tests / other tools.
export const _internal = { easterSunday, nthWeekday, lastWeekday, DAY };
