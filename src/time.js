'use strict';
// Task due dates, bookings and reminders use local wall-clock time ("YYYY-MM-DD HH:MM") in each company's time zone.
const { getSetting } = require('./db');

const tzOf = tz => tz || getSetting('timezone', 'UTC') || 'UTC';
function parts(date, tz) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(p => [p.type, p.value]));
}
function localStamp(date = new Date(), tz) {
  try { const p = parts(date, tzOf(tz)); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; }
  catch { return date.toISOString().slice(0, 16).replace('T', ' '); }
}
const localInDays = (days, tz) => localStamp(new Date(Date.now() + Number(days || 0) * 864e5), tz);
const localToday = tz => localStamp(new Date(), tz).slice(0, 10);
// Minutes the zone is ahead of UTC at a given instant.
function offsetMinutes(date, tz) {
  const p = parts(date, tzOf(tz));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}
// "2026-11-20 15:30" in the company's zone → JS Date (UTC instant).
function localToDate(stamp, tz) {
  const [d, t = '00:00'] = String(stamp).split(/[ T]/);
  const [y, m, day] = d.split('-').map(Number), [hh, mm] = t.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, day, hh, mm));
  const off = offsetMinutes(guess, tz);
  const res = new Date(guess.getTime() - off * 60000);
  const off2 = offsetMinutes(res, tz); // handles DST edges
  return off2 === off ? res : new Date(guess.getTime() - off2 * 60000);
}
const utcNowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const utcInDaysSql = d => new Date(Date.now() + Number(d) * 864e5).toISOString().slice(0, 19).replace('T', ' ');

module.exports = { localStamp, localInDays, localToday, localToDate, offsetMinutes, utcNowSql, utcInDaysSql };
