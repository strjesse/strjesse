/* =====================================================================
   Slot configuration + timezone-correct interval math.
   One place to define the bookable times. The labels here MUST match
   the labels the front-end shows (js/booking-widget.js renders whatever
   /api/availability returns, so this is the single source of truth).
   ===================================================================== */
const { DateTime } = require("luxon");

// Bookable start times each day, as human labels. Free 15-minute
// discovery calls, one every 30 minutes from 10:30am to 5:30pm, which
// leaves a 15-minute gap between calls. Edit freely.
const SLOTS = [
  "10:30 AM", "11:00 AM", "11:30 AM", "12:00 PM", "12:30 PM", "1:00 PM", "1:30 PM",
  "2:00 PM", "2:30 PM", "3:00 PM", "3:30 PM", "4:00 PM", "4:30 PM", "5:00 PM", "5:30 PM"
];

// Call length in minutes (used to compute the calendar event end).
const SESSION_MINUTES = parseInt(process.env.CALL_MINUTES || "15", 10);

// The timezone the above labels are expressed in: Sydney time, which
// follows daylight saving (AEDT UTC+11 in summer, AEST UTC+10 in winter)
// so slots line up with Jesse's Google Calendar. Fixed here on purpose so an
// old BUSINESS_TIMEZONE setting in Vercel can't put it back out of step.
const TZ = "Australia/Sydney";

// Days of week that are NOT bookable (0 = Sunday ... 6 = Saturday).
// Open Tue/Wed/Thu/Sat, so Sun(0), Mon(1) and Fri(5) are closed.
const CLOSED_DOW = (process.env.CLOSED_DOW || "0,1,5")
  .split(",")
  .map(function (s) { return parseInt(s.trim(), 10); })
  .filter(function (n) { return !isNaN(n); });

function parseLabel(label) {
  var m = String(label).match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) throw new Error("Bad slot label: " + label);
  var hour = parseInt(m[1], 10) % 12;
  if (/PM/i.test(m[3])) hour += 12;
  return { hour: hour, minute: parseInt(m[2], 10) };
}

// Given a calendar date "YYYY-MM-DD" and a slot label, return the
// UTC start/end ISO strings for that session (DST-correct via Luxon).
function slotToInterval(dateStr, label) {
  var t = parseLabel(label);
  var start = DateTime.fromISO(dateStr, { zone: TZ }).set({
    hour: t.hour, minute: t.minute, second: 0, millisecond: 0
  });
  var end = start.plus({ minutes: SESSION_MINUTES });
  return {
    label: label,
    startUTC: start.toUTC().toISO(),
    endUTC: end.toUTC().toISO(),
    weekday: start.weekday % 7 // Luxon: 1=Mon..7=Sun -> 0=Sun..6=Sat
  };
}

// No same-day bookings: the earliest bookable calendar date is tomorrow
// (in the business timezone).
function minBookableDate() {
  return DateTime.now().setZone(TZ).plus({ days: 1 }).toISODate();
}
// Bookings only open for the next 3 days (not counting today).
const WINDOW_DAYS = 3;
function maxBookableDate() {
  return DateTime.now().setZone(TZ).plus({ days: WINDOW_DAYS }).toISODate();
}
// ISO date strings (YYYY-MM-DD) compare correctly lexicographically.
function isBookableDate(dateStr) {
  return dateStr >= minBookableDate() && dateStr <= maxBookableDate();
}
// True if a slot falls on one of the bookable days (Sydney date).
function withinWindow(startUTC) {
  return DateTime.fromISO(startUTC, { zone: "utc" }).setZone(TZ).toISODate() <= maxBookableDate();
}

module.exports = { SLOTS, SESSION_MINUTES, TZ, CLOSED_DOW, parseLabel, slotToInterval, minBookableDate, maxBookableDate, isBookableDate, withinWindow };
