/* =====================================================================
   Free discovery-call widget — backed by serverless functions.
     • Step 2 slot times come from GET /api/availability (real calendar).
     • Step 3 submit books the call via POST /api/book-call (no payment),
       which creates the calendar invite and sends the confirmation.

   Falls back to a self-contained DEMO (no network) when the API is
   unreachable — so the page still works opened as a static file.
   ===================================================================== */
(function () {
  "use strict";

  var widgetRoot = document.getElementById("widget");
  if (!widgetRoot) return; // page has no booking widget

  var $ = function (id) { return document.getElementById(id); };

  // ---- Config ----
  // Fallback slots used only if the availability API can't be reached.
  var FALLBACK_SLOTS = ["10:30 AM", "11:30 AM", "12:30 PM", "1:30 PM", "2:30 PM", "3:30 PM", "4:30 PM", "5:30 PM"];
  var OPEN_DOW = [2, 3, 4, 6]; // bookable days: Tue, Wed, Thu, Sat
  var DOW = ["S", "M", "T", "W", "T", "F", "S"];

  // ---- State ----
  var today = new Date();
  today.setHours(0, 0, 0, 0);
  // No same-day bookings — earliest selectable day is tomorrow.
  var minDate = new Date(today);
  minDate.setDate(minDate.getDate() + 1);
  // Bookings only open for the next 3 days (not counting today).
  var maxDate = new Date(today);
  maxDate.setDate(maxDate.getDate() + 3);

  var state = {
    date: null,
    time: null,
    view: new Date(today.getFullYear(), today.getMonth(), 1)
  };

  // ---------------------------------------------------------------
  // Step navigation + progress
  // ---------------------------------------------------------------
  var STEP_COUNT = 5;
  function goToStep(n) {
    var prev = document.querySelector(".step.is-active");
    for (var s = 1; s <= STEP_COUNT; s++) {
      $("step-" + s).classList.toggle("is-active", s === n);
    }
    var segs = $("progress").children;
    for (var i = 0; i < segs.length; i++) {
      segs[i].classList.toggle("on", i < n);
    }
    // Steps differ in height a lot (the questionnaire is long): bring the
    // top of the widget back into view when moving between them.
    if (prev && prev.id !== "step-" + n) {
      var top = widgetRoot.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.6) {
        widgetRoot.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  // ---------------------------------------------------------------
  // STEP 1 — Calendar
  // ---------------------------------------------------------------
  var MONTHS = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];

  function isoDate(date) {
    var y = date.getFullYear();
    var m = String(date.getMonth() + 1).padStart(2, "0");
    var d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function sameDay(a, b) {
    return a && b && a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function isCurrentMonthView() {
    return state.view.getFullYear() === today.getFullYear() &&
      state.view.getMonth() === today.getMonth();
  }

  function isMaxMonthView() {
    return state.view.getFullYear() === maxDate.getFullYear() &&
      state.view.getMonth() === maxDate.getMonth();
  }

  function renderCalendar() {
    var y = state.view.getFullYear();
    var m = state.view.getMonth();
    $("calTitle").textContent = MONTHS[m] + " " + y;
    $("prevMonth").disabled = isCurrentMonthView();
    $("nextMonth").disabled = isMaxMonthView();

    var grid = $("calGrid");
    grid.innerHTML = "";

    DOW.forEach(function (d) {
      var el = document.createElement("div");
      el.className = "cal__dow";
      el.textContent = d;
      grid.appendChild(el);
    });

    var firstDow = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();

    for (var b = 0; b < firstDow; b++) {
      var blank = document.createElement("div");
      blank.className = "cal__day is-blank";
      grid.appendChild(blank);
    }

    for (var day = 1; day <= daysInMonth; day++) {
      var date = new Date(y, m, day);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal__day";
      btn.textContent = day;
      btn.setAttribute("role", "gridcell");

      var isPast = date < minDate; // today and earlier are not bookable
      var isFuture = date > maxDate; // beyond the 3-day window
      var isClosed = OPEN_DOW.indexOf(date.getDay()) === -1;

      if (isPast || isFuture || isClosed) {
        btn.disabled = true;
        btn.setAttribute("aria-disabled", "true");
      } else {
        if (sameDay(date, state.date)) btn.classList.add("is-selected");
        btn.setAttribute("aria-label", MONTHS[m] + " " + day + ", " + y);
        (function (d) {
          btn.addEventListener("click", function () { selectDate(d); });
        })(date);
      }
      grid.appendChild(btn);
    }
  }

  function selectDate(date) {
    state.date = date;
    state.time = null;
    goToStep(2);
    renderTimeStep();
  }

  $("prevMonth").addEventListener("click", function () {
    if (isCurrentMonthView()) return;
    state.view = new Date(state.view.getFullYear(), state.view.getMonth() - 1, 1);
    renderCalendar();
  });
  $("nextMonth").addEventListener("click", function () {
    if (isMaxMonthView()) return;
    state.view = new Date(state.view.getFullYear(), state.view.getMonth() + 1, 1);
    renderCalendar();
  });

  // ---------------------------------------------------------------
  // STEP 2 — Times (loaded from the availability API)
  // ---------------------------------------------------------------
  function fmtLong(date) {
    return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  }

  function renderSlots(slots) {
    var wrap = $("slots");
    wrap.innerHTML = "";

    if (!slots || !slots.length) {
      var none = document.createElement("p");
      none.className = "slots-empty";
      none.textContent = "No times left on this day — try another date.";
      wrap.appendChild(none);
      return;
    }

    slots.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "slot" + (t === state.time ? " is-selected" : "");
      b.textContent = t;
      b.addEventListener("click", function () { selectTime(t); });
      wrap.appendChild(b);
    });
  }

  // "AEDT" or "AEST" for the chosen day (slot times are Sydney time).
  function sydneyZoneName(date) {
    try {
      var noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
      var parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", timeZoneName: "short" }).formatToParts(noon);
      for (var i = 0; i < parts.length; i++) if (parts[i].type === "timeZoneName") return parts[i].value;
    } catch (e) { /* older browsers */ }
    return "";
  }

  function renderTimeStep() {
    $("timeSub").textContent = fmtLong(state.date);
    var zone = sydneyZoneName(state.date);
    $("slotsTz").textContent = "All times are Sydney time" + (zone ? " (" + zone + ")" : "") + ".";
    var wrap = $("slots");
    wrap.innerHTML = '<p class="slots-empty">Checking availability…</p>';

    fetch("/api/availability?date=" + isoDate(state.date), { headers: { "Accept": "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error("bad status"); return r.json(); })
      .then(function (data) { renderSlots(data.slots); })
      .catch(function () { renderSlots(FALLBACK_SLOTS); }); // offline/static fallback
  }

  function selectTime(t) {
    state.time = t;
    renderSummary();
    goToStep(3);
  }

  $("backToDates").addEventListener("click", function () { goToStep(1); });

  // ---------------------------------------------------------------
  // STEP 3 — Name + email
  // ---------------------------------------------------------------
  function renderSummary() {
    $("sumDate").textContent = fmtLong(state.date);
    $("sumTime").textContent = state.time || "—";
  }

  $("backToTimes").addEventListener("click", function () { goToStep(2); });

  var submitBtn = null;
  function setSubmitting(form, on) {
    if (!submitBtn) submitBtn = form.querySelector('button[type="submit"]');
    if (!submitBtn) return;
    submitBtn.disabled = on;
    if (on) {
      submitBtn.dataset.label = submitBtn.textContent;
      submitBtn.textContent = "Booking your call…";
    } else if (submitBtn.dataset.label) {
      submitBtn.textContent = submitBtn.dataset.label;
    }
  }

  function showError(form, msg) {
    var box = form.querySelector(".form-error");
    if (!box) {
      box = document.createElement("p");
      box.className = "form-error";
      form.insertBefore(box, form.firstChild);
    }
    box.textContent = msg;
  }

  // STEP 3 → name + email, then on to the questionnaire.
  $("detailsForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!this.checkValidity()) { this.reportValidity(); return; }
    showQuizPage(1);
    goToStep(4);
  });

  // ---------------------------------------------------------------
  // STEP 4 — Questionnaire → book the free call
  // ---------------------------------------------------------------
  var QUESTIONS = [
    ["location", "Where are you based?"],
    ["age", "Age"],
    ["employment", "Employment"],
    ["operating", "Operating arbitrage already?"],
    ["budget", "Start-up budget"],
    ["experience", "Experience level"],
    ["goal", "Main goal"],
    ["blocker", "Biggest blocker"]
  ];

  function answerOf(form, name) {
    var el = form.elements[name];
    if (!el) return "";
    // Checkbox groups (several answers allowed) → comma-separated list.
    var first = el.length ? el[0] : el;
    if (first.type === "checkbox") {
      return Array.prototype.filter.call(el.length ? el : [el], function (c) { return c.checked; })
        .map(function (c) { return c.value; }).join(", ");
    }
    // RadioNodeList exposes the checked value; inputs expose their value.
    return String(el.value || "").trim();
  }

  // The questionnaire is split into short parts so the widget stays compact.
  var quizPages = Array.prototype.slice.call(document.querySelectorAll("#quizForm .quiz-page"));
  var quizPage = 1;

  function showQuizPage(n) {
    quizPage = n;
    quizPages.forEach(function (p) {
      p.classList.toggle("is-active", +p.getAttribute("data-page") === n);
    });
    $("quizPartTxt").textContent = "Part " + n + " of " + quizPages.length;
    $("quizPartBar").style.width = (n / quizPages.length * 100) + "%";
    $("quizBack").textContent = n === 1 ? "← Back to your details" : "← Back";
  }

  function pageError(page, msg) {
    var box = page.querySelector(".form-error");
    if (!box) {
      box = document.createElement("p");
      box.className = "form-error";
      page.insertBefore(box, page.firstChild);
    }
    box.textContent = msg;
    box.style.display = msg ? "" : "none";
  }

  // Check every question on one part; highlight and report what's missing.
  function validatePage(form, page) {
    var firstMissing = null;
    var names = [];
    Array.prototype.forEach.call(page.querySelectorAll("input[name], textarea[name]"), function (el) {
      if (names.indexOf(el.name) === -1) names.push(el.name);
    });
    names.forEach(function (name) {
      var el = form.elements[name];
      var node = el && (el.length ? el[0] : el);
      var wrap = node && node.closest(".q");
      var missing = !answerOf(form, name) || (node.type === "number" && !node.checkValidity());
      if (wrap) wrap.classList.toggle("is-missing", missing);
      if (missing && !firstMissing) firstMissing = wrap;
    });
    if (firstMissing) {
      pageError(page, "Please answer each question to continue.");
      var top = firstMissing.getBoundingClientRect().top;
      if (top < 80 || top > window.innerHeight - 80) {
        firstMissing.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return false;
    }
    pageError(page, "");
    return true;
  }

  Array.prototype.forEach.call(document.querySelectorAll("#quizForm .quiz-next"), function (btn) {
    btn.addEventListener("click", function () {
      var page = btn.closest(".quiz-page");
      if (!validatePage($("quizForm"), page)) return;
      showQuizPage(quizPage + 1);
      var top = widgetRoot.getBoundingClientRect().top;
      if (top < 0) widgetRoot.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  $("quizBack").addEventListener("click", function () {
    if (quizPage > 1) showQuizPage(quizPage - 1);
    else goToStep(3);
  });

  // Clear a question's "missing" highlight as soon as it's answered, and the
  // part's error message once nothing on it is missing.
  function clearMissing(e) {
    var q = e.target.closest(".q");
    if (q) q.classList.remove("is-missing");
    var page = e.target.closest(".quiz-page");
    if (page && !page.querySelector(".q.is-missing")) pageError(page, "");
  }
  $("quizForm").addEventListener("input", clearMissing);
  $("quizForm").addEventListener("change", function (e) {
    clearMissing(e);
  });

  $("quizForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var form = this;

    // Pressing Enter on an earlier part submits the form: treat it as Continue.
    var current = quizPages[quizPage - 1];
    if (quizPage < quizPages.length) {
      current.querySelector(".quiz-next").click();
      return;
    }
    if (!validatePage(form, current)) return;

    // Belt and braces: every earlier part must be complete too.
    for (var p = 0; p < quizPages.length - 1; p++) {
      if (!validatePage(form, quizPages[p])) { showQuizPage(p + 1); return; }
    }

    var answers = {};
    QUESTIONS.forEach(function (q) { answers[q[0]] = answerOf(form, q[0]); });

    var hp = $("website");
    var data = {
      name:    $("name").value.trim(),
      email:   $("email").value.trim(),
      date:    isoDate(state.date),   // YYYY-MM-DD
      time:    state.time,            // "10:30 AM"
      answers: answers,
      website: hp ? hp.value : ""     // honeypot
    };

    setSubmitting(form, true);
    showError(form, "");

    fetch("/api/book-call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    })
      .then(function (r) {
        // No backend deployed (static host) → demo confirmation.
        if (r.status === 404) { showConfirmation(data, true); return null; }
        return r.text().then(function (text) {
          var body = null;
          try { body = JSON.parse(text); } catch (e) { /* non-JSON */ }
          return { ok: r.ok, body: body };
        });
      })
      .then(function (res) {
        if (!res) return; // handled above
        if (res.ok && res.body && res.body.ok) {
          showConfirmation(data, false);
          return;
        }
        throw new Error((res.body && res.body.error) || "Could not book the call. Please try again.");
      })
      .catch(function (err) {
        // Network failure (e.g. opened as a static file) → demo confirmation.
        if (err && err.message === "Failed to fetch") {
          showConfirmation(data, true);
        } else {
          setSubmitting(form, false);
          showError(form, err.message || "Something went wrong. Please try again.");
        }
      });
  });

  // ---------------------------------------------------------------
  // STEP 5 — Confirmation
  // ---------------------------------------------------------------
  function showConfirmation(data, demo) {
    var when = data && data.date ? fmtLong(parseISO(data.date)) : "your selected day";
    var time = (data && data.time) || "your selected time";
    var email = (data && data.email) || "your email";
    $("confirmText").innerHTML =
      "Your free discovery call is booked for <span class=\"hl\">" + when +
      "</span> at <span class=\"hl\">" + time +
      "</span>. A calendar invite and confirmation are on the way to <span class=\"hl\">" +
      escapeHtml(email) + "</span>.";
    var demoNote = document.querySelector(".confirm__demo");
    if (demoNote) demoNote.style.display = demo ? "" : "none";
    goToStep(5);
  }

  function parseISO(s) {
    var p = String(s).split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---- Init ----
  renderCalendar();

  goToStep(1);
})();
