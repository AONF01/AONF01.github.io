/* PayCalc — 2027 tax deadline D-day calendar.
 * Works on /ko/tax-calendar-2027.html and /en/tax-calendar-2027.html.
 * The event list is static HTML (one <li> per deadline); this script only adds
 * the D-day count, the country filter, and the .ics download. No network calls.
 */
(function () {
  "use strict";

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var list = $("#cal-list");
  var config = $("#cal-config");
  if (!list || !config) return;

  var cfg = config.dataset;
  var items = $all(".cal-item", list);
  var filterButtons = $all(".cal-filter");
  var countEl = $("#cal-count");
  var nextEl = $("#cal-next");
  var emptyEl = $("#cal-empty");
  var icsBtn = $("#cal-ics");
  var activeFilter = "ALL";

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

  function parseISODate(s) {
    var p = s.split("-");
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function daysBetween(from, to) {
    // Both are local midnights; round absorbs daylight-saving hour shifts.
    return Math.round((to.getTime() - from.getTime()) / 86400000);
  }

  function fill(tpl, map) {
    return tpl.replace(/\{(\w+)\}/g, function (_, k) { return map[k] !== undefined ? map[k] : ""; });
  }

  function ddayText(days) {
    if (days === 0) return cfg.ddayToday;
    if (days > 0) return fill(cfg.ddayFuture, { n: days });
    return fill(cfg.ddayPast, { n: -days });
  }

  function longDate(d) {
    try {
      return d.toLocaleDateString(cfg.lang === "ko" ? "ko-KR" : "en-US",
        { year: "numeric", month: "long", day: "numeric", weekday: "short" });
    } catch (e) {
      return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
    }
  }

  function update(nextItem) {
    var today = startOfDay(new Date());
    var total = items.length;
    var shown = 0;
    var nearest = null;
    var nearestDays = Infinity;

    items.forEach(function (item) {
      var date = parseISODate(item.dataset.date);
      var days = daysBetween(today, date);
      var badge = $("[data-dday]", item);
      if (badge) {
        badge.textContent = ddayText(days);
        badge.classList.toggle("is-today", days === 0);
        badge.classList.toggle("is-soon", days > 0 && days <= 14);
        badge.classList.toggle("is-past", days < 0);
      }
      item.classList.toggle("is-past", days < 0);
      item.classList.toggle("cal-item--next", false);

      var visible = activeFilter === "ALL" || item.dataset.country === activeFilter;
      item.hidden = !visible;
      if (visible) {
        shown += 1;
        if (days >= 0 && days < nearestDays) {
          nearestDays = days;
          nearest = { item: item, date: date, days: days };
        }
      }
    });

    if (countEl) countEl.textContent = fill(cfg.countTpl, { shown: shown, total: total });
    if (emptyEl) emptyEl.hidden = shown !== 0;

    if (nearest) {
      nearest.item.classList.add("cal-item--next");
      if (nextEl) {
        nextEl.hidden = false;
        nextEl.textContent = fill(cfg.nextTpl, {
          date: longDate(nearest.date),
          title: nearest.item.dataset.title,
          dday: ddayText(nearest.days)
        });
      }
    } else if (nextEl) {
      if (shown > 0) {
        nextEl.hidden = false;
        nextEl.textContent = cfg.nextNone;
      } else {
        nextEl.hidden = true;
      }
    }
  }

  filterButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      activeFilter = btn.dataset.filter || "ALL";
      filterButtons.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      update();
    });
  });

  /* ------------------------------------------------------------- .ics export */

  function icsEscape(s) {
    return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function ymd(d) { return String(d.getFullYear()) + pad(d.getMonth() + 1) + pad(d.getDate()); }

  function foldLine(line) {
    // RFC 5545: no content line longer than 75 octets; continuation lines start with a space.
    var encoder = (typeof TextEncoder !== "undefined") ? new TextEncoder() : null;
    if (!encoder) return line;
    var chars = Array.from(line);
    var lines = [];
    var cur = "";
    var bytes = 0;
    for (var i = 0; i < chars.length; i++) {
      var c = chars[i];
      var b = encoder.encode(c).length;
      var limit = lines.length === 0 ? 75 : 74;
      if (bytes + b > limit && cur) {
        lines.push(cur);
        cur = "";
        bytes = 0;
      }
      cur += c;
      bytes += b;
    }
    if (cur) lines.push(cur);
    return lines.map(function (l, idx) { return idx === 0 ? l : " " + l; }).join("\r\n");
  }

  function utcStamp(d) {
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
  }

  function buildIcs() {
    var now = utcStamp(new Date());
    var out = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:" + cfg.prodid,
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:" + icsEscape(cfg.calname),
      "X-WR-TIMEZONE:Asia/Seoul"
    ];
    items.forEach(function (item) {
      var start = parseISODate(item.dataset.date);
      var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
      var title = "[" + item.dataset.country + "] " + item.dataset.title;
      var desc = item.dataset.desc + "\n" + (cfg.lang === "ko" ? "출처: " : "Source: ") +
        item.dataset.source + " " + item.dataset.url;
      var event = [
        "BEGIN:VEVENT",
        "UID:paycalc-2027-" + item.dataset.id + "@aonf01.github.io",
        "DTSTAMP:" + now,
        "DTSTART;VALUE=DATE:" + ymd(start),
        "DTEND;VALUE=DATE:" + ymd(end),
        "SUMMARY:" + icsEscape(title),
        "DESCRIPTION:" + icsEscape(desc),
        "TRANSP:TRANSPARENT",
        "END:VEVENT"
      ];
      event.forEach(function (line) { out.push(foldLine(line)); });
    });
    out.push("END:VCALENDAR");
    return out.join("\r\n") + "\r\n";
  }

  if (icsBtn) {
    icsBtn.addEventListener("click", function () {
      var blob = new Blob([buildIcs()], { type: "text/calendar;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = cfg.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
  }

  update();
})();
