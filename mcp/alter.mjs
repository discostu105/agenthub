// Whether a dataset is likely out of date, as a sentence for the reader or undefined.
const DAY = 24 * 60 * 60 * 1000;
// How often Statistik Austria says it changes a dataset, in days.
const RHYTHMS = { monatlich: 31, quartalsweise: 92, halbjährlich: 183, jährlich: 366 };
// Figures often come a few months late. Only who misses two dates by far has stopped.
const MISSED = 2;
const GRACE_DAYS = 90;
const OLD_YEARS = 5;

/** @param {{ updated?: string, rhythm?: string }} dataset @param {number} [now] */
export function outdated({ updated, rhythm }, now = Date.now()) {
  const age = (now - Date.parse(updated ?? '')) / DAY;
  if (!(age > 0)) return undefined;
  const due = RHYTHMS[rhythm];
  if (due && age > due * MISSED + GRACE_DAYS)
    return `Probably discontinued: updates are due "${rhythm}", but the last one was on ${updated}. Look for a newer edition or base year.`;
  // Other publishers do not always keep the date at data.gv.at: some files are newer than it says.
  if (!due && age > OLD_YEARS * 365)
    return `Probably old: no change is recorded since ${updated}. The file itself may be newer, check its latest period before you use it.`;
  return undefined;
}
