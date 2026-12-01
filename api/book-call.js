/* =====================================================================
   POST /api/book-call  — free 15-minute discovery call.
   Body: { name, email, date: "YYYY-MM-DD", time: "10:30 AM",
           answers: { location, age, employment, operating, budget,
                      experience, goal, blocker }, website }

   No payment: re-checks the slot is still free, then creates the Google
   Calendar event (inviting the client) and sends the confirmation email.
   `website` is a hidden honeypot field; bots fill it, people don't.

   Optional env: MEETING_URL (your permanent Zoom/Meet room link)
   ===================================================================== */
const { SLOTS, SESSION_MINUTES, slotToInterval, isBookableDate, withinWindow } = require("../lib/slots");
const { calendarConfigured, workspaceMode, getBusy, createEvent } = require("../lib/google");
const { emailConfigured, sendConfirmation } = require("../lib/email");

// Questionnaire answers, in the order they appear on the calendar event.
const QUESTIONS = [
  ["location", "Based in"],
  ["age", "Age"],
  ["employment", "Employment"],
  ["operating", "Operating arbitrage already"],
  ["budget", "Start-up budget"],
  ["experience", "Experience level"],
  ["goal", "Main goal"],
  ["blocker", "Biggest blocker"]
];

function answersBlock(raw) {
  var a = raw && typeof raw === "object" ? raw : {};
  return QUESTIONS.map(function (q) {
    var v = (a[q[0]] == null ? "" : String(a[q[0]])).trim().slice(0, 600);
    return q[1] + ": " + (v || "(not answered)");
  }).join("\n");
}

// Pull the Google Meet URL out of a created event.
function meetLinkOf(ev, fallback) {
  if (ev && ev.hangoutLink) return ev.hangoutLink;
  var eps = ev && ev.conferenceData && ev.conferenceData.entryPoints;
  if (eps) {
    for (var i = 0; i < eps.length; i++) {
      if (eps[i].entryPointType === "video" && eps[i].uri) return eps[i].uri;
    }
  }
  return fallback || "";
}

module.exports = async function (req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  try {
    var body = req.body || {};
    var name = (body.name || "").toString().trim().slice(0, 120);
    var email = (body.email || "").toString().trim().slice(0, 200);
    var date = (body.date || "").toString();
    var time = (body.time || "").toString();

    // Honeypot filled → pretend success, do nothing.
    if (body.website) return res.json({ ok: true });

    if (!name) return res.status(400).json({ error: "Please enter your name." });
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.status(400).json({ error: "Valid email required" });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || SLOTS.indexOf(time) === -1) {
      return res.status(400).json({ error: "Invalid date or time" });
    }
    if (!isBookableDate(date)) {
      return res.status(400).json({ error: "Please choose the next available day or later." });
    }

    var iv = slotToInterval(date, time);
    if (new Date(iv.startUTC).getTime() < Date.now()) {
      return res.status(400).json({ error: "That time has passed" });
    }
    if (!withinWindow(iv.startUTC)) {
      return res.status(400).json({ error: "Calls can only be booked up to 48 hours ahead." });
    }

    if (!calendarConfigured()) {
      console.error("book-call: calendar not configured");
      return res.status(503).json({ error: "Booking is temporarily unavailable. Please email info@strjesse.com.au." });
    }

    // Last-moment double-booking guard.
    var busy = await getBusy(iv.startUTC, iv.endUTC);
    var s = new Date(iv.startUTC).getTime();
    var e = new Date(iv.endUTC).getTime();
    var conflict = busy.some(function (b) {
      return s < new Date(b.end).getTime() && e > new Date(b.start).getTime();
    });
    if (conflict) return res.status(409).json({ error: "That time was just booked — please pick another." });

    var autoMeet = workspaceMode();
    var meet = process.env.MEETING_URL || "";
    var joinLine = autoMeet
      ? "A Google Meet link is attached to this invite."
      : (meet ? "Join: " + meet : "Add the meeting link to this event.");

    var createdEvent = await createEvent({
      summary: "Discovery call — " + (name || email),
      description:
        "Free " + SESSION_MINUTES + "-minute discovery call.\n\n" +
        "Client: " + name + "\n" +
        "Email: " + email + "\n\n" +
        "Questionnaire\n" +
        answersBlock(body.answers) + "\n\n" +
        joinLine,
      location: autoMeet ? undefined : meet,
      start: { dateTime: iv.startUTC, timeZone: "UTC" },
      end: { dateTime: iv.endUTC, timeZone: "UTC" },
      attendees: [{ email: email, displayName: name || undefined }],
      reminders: { useDefault: true }
    });

    // The booking stands even if the email fails; the calendar invite still goes out.
    try {
      if (emailConfigured()) {
        await sendConfirmation({
          name: name,
          email: email,
          startUTC: iv.startUTC,
          durationMin: SESSION_MINUTES,
          meetLink: meetLinkOf(createdEvent, meet)
        });
      }
    } catch (err) {
      console.error("Confirmation email failed:", err);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("book-call error:", err);
    res.status(500).json({ error: "Could not book the call. Please try again." });
  }
};
