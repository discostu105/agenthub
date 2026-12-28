// Austrian public holidays (§ 7 Arbeitsruhegesetz). Computed, because half of them move with Easter.
// This folder is bundled for Cloudflare: no Node modules here.

const DAY_MS = 24 * 60 * 60 * 1000;
const FIXED = ['01-01', '01-06', '05-01', '08-15', '10-26', '11-01', '12-08', '12-25', '12-26'];
// Days after Easter Sunday: Easter Monday, Ascension, Whit Monday, Corpus Christi.
const AFTER_EASTER = [1, 39, 50, 60];

// Easter Sunday in the Gregorian calendar (Meeus/Jones/Butcher), as milliseconds at midnight UTC.
function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

// day as YYYY-MM-DD
export function isHoliday(day) {
  if (FIXED.includes(day.slice(5))) return true;
  return AFTER_EASTER.includes((Date.parse(`${day}T00:00:00Z`) - easter(Number(day.slice(0, 4)))) / DAY_MS);
}
