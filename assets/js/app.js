/* PayCalc — page wiring. Pure formatting + DOM glue; all maths lives in calc.js. */
(function () {
  "use strict";

  var C = window.Calc;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function val(el, fallback) {
    if (!el) return fallback;
    var n = parseFloat(String(el.value).replace(/,/g, ""));
    return isFinite(n) ? n : fallback;
  }
  function setText(el, text) { if (el) el.textContent = text; }

  var usd0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  var usd2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var krw0 = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });

  function usd(v, cents) { return "$" + (cents ? usd2 : usd0).format(isFinite(v) ? v : 0); }
  function krw(v) { return krw0.format(Math.round(isFinite(v) ? v : 0)) + "원"; }
  function pct(v, digits) { return (v * 100).toFixed(digits === undefined ? 1 : digits) + "%"; }
  function num(v, digits) { return new Intl.NumberFormat("en-US", { maximumFractionDigits: digits === undefined ? 1 : digits }).format(isFinite(v) ? v : 0); }

  /* ---------------------------------------------------------- mobile menu */

  var toggle = $(".nav-toggle"), nav = $("#site-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  /* --------------------------------------------------------------- charts */

  function lineChart(canvas, cfg) {
    if (!canvas || !canvas.getContext) return;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 480;
    var h = parseInt(canvas.getAttribute("data-height") || "210", 10);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = h + "px";
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var padL = 8, padR = 8, padT = 12, padB = 24;
    var plotW = w - padL - padR, plotH = h - padT - padB;
    var max = 0, series = cfg.series || [];
    series.forEach(function (s) { s.values.forEach(function (v) { if (v > max) max = v; }); });
    if (max <= 0) max = 1;
    max = max * 1.08;

    ctx.strokeStyle = "#e2e7ee";
    ctx.lineWidth = 1;
    for (var g = 0; g <= 3; g++) {
      var y = padT + (plotH * g) / 3;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    }

    series.forEach(function (s) {
      var n = s.values.length;
      if (!n) return;
      ctx.beginPath();
      for (var i = 0; i < n; i++) {
        var x = padL + (plotW * (n === 1 ? 0 : i / (n - 1)));
        var yy = padT + plotH - (plotH * (s.values[i] / max));
        if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.strokeStyle = s.color || "#0f766e";
      ctx.lineWidth = 2.2;
      ctx.lineJoin = "round";
      ctx.stroke();
      if (s.fill) {
        ctx.lineTo(padL + plotW, padT + plotH);
        ctx.lineTo(padL, padT + plotH);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
      }
    });

    if (cfg.labels && cfg.labels.length) {
      ctx.fillStyle = "#75859a";
      ctx.font = "11px -apple-system, Segoe UI, sans-serif";
      ctx.textBaseline = "top";
      var labels = cfg.labels;
      ctx.textAlign = "left";
      ctx.fillText(labels[0], padL, h - padB + 7);
      if (labels.length > 1) {
        ctx.textAlign = "center";
        ctx.fillText(labels[Math.floor(labels.length / 2)], padL + plotW / 2, h - padB + 7);
        ctx.textAlign = "right";
        ctx.fillText(labels[labels.length - 1], w - padR, h - padB + 7);
      }
    }
  }

  function barList(el, gross, rows) {
    if (!el) return;
    el.innerHTML = rows.map(function (r) {
      var w = gross > 0 ? (r[1] / gross) * 100 : 0;
      return '<div class="bar-row"><div class="bar-top"><span>' + r[0] + "</span><b>" + r[3] +
        '</b></div><div class="bar-track"><div class="bar-fill ' + r[2] + '" style="width:' +
        Math.max(0, Math.min(100, w)).toFixed(1) + '%"></div></div></div>';
    }).join("");
  }

  function bind(root, selectors, fn) {
    selectors.forEach(function (sel) {
      var el = $(sel, root);
      if (!el) return;
      el.addEventListener("input", fn);
      el.addEventListener("change", fn);
    });
  }

  /* -------------------------------------------------------- EN: salary */

  function initEnSalary() {
    var root = $("#calc-salary");
    if (!root) return;

    var basisRadios = $all('input[name="payBasis"]', root);
    var amountInput = $("#sal-amount", root);

    function basis() {
      var checked = basisRadios.filter(function (r) { return r.checked; })[0];
      return checked ? checked.value : "hourly";
    }

    function render() {
      var b = basis();
      var amount = Math.max(0, val(amountInput, b === "hourly" ? 25 : 60000));
      setText($("#sal-amount-label"), b === "hourly" ? "Hourly rate (USD)" : "Annual salary (USD)");
      setText($("#sal-amount-hint"), b === "hourly"
        ? "Gross pay per hour before tax"
        : "Gross annual pay before tax and deductions");

      var res = C.salaryConvert({
        basis: b,
        amount: amount,
        hoursPerWeek: val($("#sal-hours", root), 40),
        weeksPerYear: val($("#sal-weeks", root), 52)
      });

      setText($("#out-hourly"), usd(res.hourly, true));
      setText($("#out-daily"), usd(res.daily, true));
      setText($("#out-weekly"), usd(res.weekly, true));
      setText($("#out-biweekly"), usd(res.biweekly, true));
      setText($("#out-semi"), usd(res.semiMonthly, true));
      setText($("#out-monthly"), usd(res.monthly, true));
      setText($("#out-annual"), usd(res.annual));
      setText($("#sal-hours-year"), num(res.hoursPerYear, 0));

      var th = C.usTakeHome({
        annualGross: res.annual,
        filingStatus: $("#th-filing", root).value,
        stateRatePct: val($("#th-state-rate", root), 0),
        deferralPct: val($("#th-401k", root), 0),
        healthPremiumAnnual: val($("#th-premium", root), 0)
      });

      setText($("#th-gross"), usd(th.gross));
      setText($("#th-fed"), usd(th.federalTax));
      setText($("#th-fica"), usd(th.fica));
      setText($("#th-state"), usd(th.stateTax));
      setText($("#th-deferral"), usd(th.deferral));
      setText($("#th-net"), usd(th.net));
      setText($("#th-monthly"), usd(th.monthlyNet));
      setText($("#th-biweekly"), usd(th.biweeklyNet));
      setText($("#th-eff"), pct(th.effectiveRate));
      setText($("#th-taxable"), usd(th.taxableIncome));

      barList($("#th-bars"), th.gross, [
        ["Take-home pay", th.net, "bar-fill--net", usd(th.net)],
        ["Federal income tax", th.federalTax, "bar-fill--tax", usd(th.federalTax)],
        ["Social Security + Medicare", th.fica, "bar-fill--tax", usd(th.fica)],
        ["State income tax", th.stateTax, "bar-fill--tax", usd(th.stateTax)],
        ["401(k) contribution", th.deferral, "bar-fill--ins", usd(th.deferral)],
        ["Health insurance premiums", th.premium, "bar-fill--ins", usd(th.premium)]
      ]);
    }

    basisRadios.forEach(function (r) { r.addEventListener("change", render); });
    bind(root, ["#sal-amount", "#sal-hours", "#sal-weeks", "#th-filing", "#th-state-rate",
      "#th-401k", "#th-premium"], render);
    render();
  }

  /* ------------------------------------------------------ EN: compound */

  function initEnCompound() {
    var root = $("#calc-compound");
    if (!root) return;
    var chart = $("#compound-chart");
    var table = $("#compound-table tbody");

    function render() {
      var res = C.compound({
        principal: val($("#ci-principal", root), 10000),
        monthly: val($("#ci-monthly", root), 500),
        annualRatePct: val($("#ci-rate", root), 7),
        years: val($("#ci-years", root), 25),
        compPerYear: val($("#ci-freq", root), 12),
        timing: $("#ci-timing", root).value,
        inflationPct: val($("#ci-inflation", root), 0)
      });

      setText($("#ci-out-fv"), usd(res.futureValue));
      setText($("#ci-out-contrib"), usd(res.contributed));
      setText($("#ci-out-interest"), usd(res.interest));
      setText($("#ci-out-real"), usd(res.realValue));
      setText($("#ci-out-ear"), pct(res.effectiveAnnualRate, 2));
      setText($("#ci-out-multiple"), res.multiple ? res.multiple.toFixed(2) + "x" : "—");
      setText($("#ci-out-years"), res.years);

      var labels = res.schedule.map(function (s) { return "Year " + s.year; });
      lineChart(chart, {
        labels: labels,
        series: [
          { values: res.schedule.map(function (s) { return s.balance; }), color: "#0f766e", fill: "rgba(15,118,110,.10)" },
          { values: res.schedule.map(function (s) { return s.contributed; }), color: "#94a3b8" }
        ]
      });

      if (table) {
        var rows = res.schedule.filter(function (s) { return s.year > 0; });
        var step = rows.length > 40 ? 5 : rows.length > 24 ? 2 : 1;
        table.innerHTML = rows.filter(function (s, i) { return i % step === 0 || i === rows.length - 1; })
          .map(function (s) {
            return "<tr><td>Year " + s.year + "</td><td>" + usd(s.contributed) + "</td><td>" +
              usd(s.interest) + "</td><td><strong>" + usd(s.balance) + "</strong></td></tr>";
          }).join("");
      }
    }

    bind(root, ["#ci-principal", "#ci-monthly", "#ci-rate", "#ci-years", "#ci-freq",
      "#ci-timing", "#ci-inflation"], render);
    render();
    window.addEventListener("resize", render);
  }

  /* ------------------------------------------------------ EN: freelance */

  function initEnFreelance() {
    var root = $("#calc-freelance");
    if (!root) return;

    function renderRate() {
      var res = C.freelanceRate({
        targetNet: val($("#fr-target", root), 90000),
        expenses: val($("#fr-expenses", root), 12000),
        billableHoursPerWeek: val($("#fr-hours", root), 25),
        weeksPerYear: val($("#fr-weeks", root), 48),
        filingStatus: $("#fr-filing-rate", root).value,
        stateRatePct: val($("#fr-state-rate", root), 0)
      });
      setText($("#fr-out-hourly"), usd(res.hourlyRate, true));
      setText($("#fr-out-day"), usd(res.hourlyRate * 8, true));
      setText($("#fr-out-gross"), usd(res.gross));
      setText($("#fr-out-monthly"), usd(res.monthlyGross));
      setText($("#fr-out-tax"), usd(res.reservedForTax));
      setText($("#fr-out-hours"), num(res.billableHours, 0));
    }

    function renderTake() {
      var res = C.freelanceTakeHome({
        gross: val($("#fr-gross", root), 120000),
        expenses: val($("#fr-gross-expenses", root), 15000),
        filingStatus: $("#fr-filing", root).value,
        stateRatePct: val($("#fr-gross-state", root), 0)
      });
      setText($("#fr-t-out-net"), usd(res.net));
      setText($("#fr-t-out-monthly"), usd(res.monthlyNet));
      setText($("#fr-t-out-setaside"), usd(res.quarterlySetAside));
      setText($("#fr-t-out-setax"), usd(res.seTax));
      setText($("#fr-t-out-fed"), usd(res.federalTax));
      setText($("#fr-t-out-state"), usd(res.stateTax));
      setText($("#fr-t-out-agI"), usd(res.agi));
      setText($("#fr-t-out-eff"), pct(res.effectiveRate));
      barList($("#fr-bars"), res.gross, [
        ["Your take-home", res.net, "bar-fill--net", usd(res.net)],
        ["Self-employment tax", res.seTax, "bar-fill--tax", usd(res.seTax)],
        ["Federal income tax", res.federalTax, "bar-fill--tax", usd(res.federalTax)],
        ["State income tax", res.stateTax, "bar-fill--tax", usd(res.stateTax)],
        ["Business expenses", res.expenses, "bar-fill--ins", usd(res.expenses)]
      ]);
    }

    $all("[data-fr-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var target = btn.getAttribute("data-fr-tab");
        $all("[data-fr-tab]").forEach(function (b) {
          var on = b === btn;
          b.classList.toggle("btn", on);
          b.classList.toggle("btn--ghost", !on);
          b.setAttribute("aria-selected", on ? "true" : "false");
        });
        $all("[data-fr-panel]").forEach(function (p) {
          p.hidden = p.getAttribute("data-fr-panel") !== target;
        });
        if (target === "rate") renderRate(); else renderTake();
      });
    });

    bind(root, ["#fr-target", "#fr-expenses", "#fr-hours", "#fr-weeks", "#fr-filing-rate", "#fr-state-rate"], renderRate);
    bind(root, ["#fr-gross", "#fr-gross-expenses", "#fr-filing", "#fr-gross-state"], renderTake);
    renderRate();
    renderTake();
  }

  /* ---------------------------------------------------------- EN: loan */

  function initEnLoan() {
    var root = $("#calc-loan");
    if (!root) return;
    var table = $("#loan-table tbody");
    var chart = $("#loan-chart");

    function payoffDate(months) {
      var d = new Date();
      d.setMonth(d.getMonth() + months);
      return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    }

    function render() {
      var principal = val($("#ln-principal", root), 350000);
      var ratePct = val($("#ln-rate", root), 6.5);
      var years = Math.max(0.5, val($("#ln-years", root), 30));
      var extra = Math.max(0, val($("#ln-extra", root), 0));
      var months = Math.round(years * 12);

      var sum = C.loanSummary({ principal: principal, annualRatePct: ratePct, months: months, extraMonthly: extra });
      var res = sum.withExtra;
      var escrow = (Math.max(0, val($("#ln-tax", root), 0)) + Math.max(0, val($("#ln-ins", root), 0))) / 12;

      setText($("#ln-out-payment"), usd(res.payment));
      setText($("#ln-out-total"), usd(res.payment + escrow));
      setText($("#ln-out-interest"), usd(res.totalInterest));
      setText($("#ln-out-paid"), usd(res.totalPaid));
      setText($("#ln-out-months"), res.payoffMonths + " months");
      setText($("#ln-out-payoff"), payoffDate(res.payoffMonths));
      setText($("#ln-out-saved"), usd(sum.interestSaved));
      setText($("#ln-out-shorter"), sum.monthsSaved > 0 ? sum.monthsSaved + " months earlier" : "Same term");
      setText($("#ln-out-ratio"), res.totalPaid > 0 ? pct(res.totalInterest / principal, 1) : "0%");

      if (chart) {
        var vals = res.monthlyRows.map(function (r) { return r.balance; });
        lineChart(chart, {
          labels: ["Now", "Year " + Math.ceil(res.payoffMonths / 24), "Year " + Math.ceil(res.payoffMonths / 12)],
          series: [{ values: vals, color: "#0f766e", fill: "rgba(15,118,110,.10)" }]
        });
      }

      if (table) {
        table.innerHTML = sum.years.map(function (y) {
          return "<tr><td>Year " + y.year + "</td><td>" + usd(y.principal) + "</td><td>" + usd(y.interest) +
            "</td><td>" + usd(y.balance) + "</td></tr>";
        }).join("");
      }
    }

    bind(root, ["#ln-principal", "#ln-rate", "#ln-years", "#ln-extra", "#ln-tax", "#ln-ins"], render);
    render();
    window.addEventListener("resize", render);
  }

  /* ------------------------------------------------ KO: 연봉 실수령액 */

  function initKoSalary() {
    var root = $("#calc-ksalary");
    if (!root) return;
    var mealToggle = $("#ks-meal-on", root);
    var mealInput = $("#ks-meal", root);

    function render() {
      var useMeal = mealToggle ? mealToggle.checked : true;
      if (mealInput) mealInput.disabled = !useMeal;

      var res = C.krSalary({
        monthlyGross: val($("#ks-gross", root), 3500000),
        mealAllowance: useMeal ? val(mealInput, 200000) : 0,
        includeMeal: useMeal,
        bonusAnnual: val($("#ks-bonus", root), 0),
        dependents: val($("#ks-deps", root), 1)
      });

      setText($("#ks-out-net"), krw(res.net));
      setText($("#ks-out-net-annual"), "연 실수령 약 " + krw(res.netAnnual));
      setText($("#ks-out-deductions"), krw(res.deductions));
      setText($("#ks-out-eff"), pct(res.effectiveRate));
      setText($("#ks-out-gross"), krw(res.gross));

      setText($("#ks-np"), krw(res.pension));
      setText($("#ks-health"), krw(res.health));
      setText($("#ks-ltc"), krw(res.ltc));
      setText($("#ks-emp"), krw(res.employment));
      setText($("#ks-tax"), krw(res.incomeTax));
      setText($("#ks-local"), krw(res.localTax));
      setText($("#ks-deduct-total"), krw(res.deductions));
      setText($("#ks-ins-total"), krw(res.insuranceTotal));
      setText($("#ks-annual-tax"), krw(res.annualIncomeTax));
      setText($("#ks-taxable"), krw(res.taxableBase));

      barList($("#ks-bars"), res.gross, [
        ["실수령액", res.net, "bar-fill--net", krw(res.net)],
        ["소득세", res.incomeTax + res.localTax, "bar-fill--tax", krw(res.incomeTax + res.localTax)],
        ["국민연금", res.pension, "bar-fill--ins", krw(res.pension)],
        ["건강보험", res.health, "bar-fill--ins", krw(res.health)],
        ["장기요양보험", res.ltc, "bar-fill--ins", krw(res.ltc)],
        ["고용보험", res.employment, "bar-fill--ins", krw(res.employment)]
      ]);
    }

    if (mealToggle) mealToggle.addEventListener("change", render);
    bind(root, ["#ks-gross", "#ks-meal", "#ks-bonus", "#ks-deps"], render);
    render();
  }

  /* --------------------------------------------- KO: 프리랜서 3.3% 세금 */

  function initKoFreelance() {
    var root = $("#calc-kfreelance");
    if (!root) return;

    var modeRadios = $all('input[name="kf-exp-mode"]', root);
    var pctField = $("#kf-pct-field", root);
    var amountField = $("#kf-amount-field", root);
    var yearRadios = $all('input[name="kf-year"]', root);

    function mode() {
      var checked = modeRadios.filter(function (r) { return r.checked; })[0];
      return checked ? checked.value : "pct";
    }

    // 지급일 기준 원천징수 세율: 2026년까지 3.3% / 2027년 일반 2.2% / 2027년 유지 업종 3.3%
    function withholding() {
      var checked = yearRadios.filter(function (r) { return r.checked; })[0];
      var v = checked ? checked.value : "2026";
      if (v === "2027") return { year: 2027, retained: false };
      if (v === "2027-retained") return { year: 2027, retained: true };
      return { year: 2026, retained: false };
    }

    function signed(v) { return (v > 0 ? "+" : "") + krw(v); }

    function render() {
      var m = mode();
      if (pctField) pctField.hidden = m !== "pct";
      if (amountField) amountField.hidden = m !== "amount";

      var pick = withholding();
      var res = C.krFreelance({
        revenue: val($("#kf-revenue", root), 50000000),
        expensePct: val($("#kf-pct", root), 60),
        expenses: m === "amount" ? val($("#kf-amount", root), 0) : undefined,
        dependents: val($("#kf-deps", root), 1),
        pensionAnnual: val($("#kf-pension", root), 0),
        year: pick.year,
        retained: pick.retained
      });

      var rate = res.withholdingRates;
      var incomeLabel = Math.round(rate.incomeRate * 100) + "%";
      var localLabel = (rate.localRate * 100).toFixed(1) + "%";
      var totalLabel = (rate.totalRate * 100).toFixed(1) + "%";

      setText($("#kf-out-net"), krw(res.net));
      setText($("#kf-out-monthly"), "월 평균 약 " + krw(res.monthlyNet));
      setText($("#kf-lbl-split-withheld"), "원천징수 " + totalLabel);
      setText($("#kf-out-withheld"), krw(res.withheld));
      setText($("#kf-out-tax"), krw(res.totalTax));
      setText($("#kf-out-eff"), pct(res.effectiveRate));

      var diffEl = $("#kf-out-diff");
      var diffLabel = $("#kf-out-diff-label");
      if (diffEl) {
        diffEl.textContent = krw(Math.abs(res.refund));
        diffEl.classList.toggle("neg", res.refund < 0);
      }
      if (diffLabel) {
        diffLabel.textContent = res.refund >= 0 ? "5월 종합소득세 신고 후 돌려받을 금액(환급 예상)" : "5월 종합소득세 신고 때 더 낼 금액(추납 예상)";
      }

      // 2027년 지급분부터 달라지는 차액 (같은 매출 기준 3.3% vs 2.2%)
      setText($("#kf-out-save"), signed(res.withholdingDifference) + " (" + (res.revenue > 0 ? (res.withholdingDifference / res.revenue * 100).toFixed(1) : "0.0") + "%p)");
      setText($("#kf-out-save-sub"), "1년 매출 기준 3.3% " + krw(res.withheldAt33) + " → 2.2% " + krw(res.withheldAt22) + " · 월 환산 " + signed(Math.round(res.withholdingDifference / 12)));
      setText($("#kf-cmp-w26"), krw(res.withheldAt33));
      setText($("#kf-cmp-n26"), krw(res.takeHomeAt33));
      setText($("#kf-cmp-w27"), krw(res.withheldAt22));
      setText($("#kf-cmp-n27"), krw(res.takeHomeAt22));
      setText($("#kf-cmp-monthly"), "월 환산(연 매출 ÷ 12): 3.3% 원천징수 " + krw(res.withheldAt33 / 12) + " → 2.2% " + krw(res.withheldAt22 / 12) + " · 월 " + signed(Math.round(res.withholdingDifference / 12)));

      setText($("#kf-lbl-withheld-income"), "원천징수 소득세 (" + incomeLabel + ")");
      setText($("#kf-lbl-withheld-local"), "원천징수 지방소득세 (" + localLabel + ")");
      setText($("#kf-income"), krw(res.businessIncome));
      setText($("#kf-expense"), krw(res.expenses));
      setText($("#kf-base"), krw(res.taxableBase));
      setText($("#kf-income-tax"), krw(res.decidedTax));
      setText($("#kf-local"), krw(res.localTax));
      setText($("#kf-withheld-income"), krw(res.withheldIncomeTax));
      setText($("#kf-withheld-local"), krw(res.withheldLocalTax));
      setText($("#kf-after-withheld"), krw(res.takeHomeAfterWithholding));

      barList($("#kf-bars"), res.revenue, [
        ["필요경비", res.expenses, "bar-fill--ins", krw(res.expenses)],
        ["종합소득세·지방소득세", res.totalTax, "bar-fill--tax", krw(res.totalTax)],
        ["내 몫 (세후 소득)", res.net, "bar-fill--net", krw(res.net)]
      ]);
    }

    modeRadios.forEach(function (r) { r.addEventListener("change", render); });
    yearRadios.forEach(function (r) { r.addEventListener("change", render); });
    bind(root, ["#kf-revenue", "#kf-pct", "#kf-amount", "#kf-deps", "#kf-pension"], render);
    render();
  }

  /* ------------------------------------------- KO: 예금·적금 이자 계산 */

  function initKoInterest() {
    var root = $("#calc-kinterest");
    if (!root) return;

    var modeRadios = $all('input[name="ki-mode"]', root);
    var principalField = $("#ki-principal-field", root);
    var monthlyField = $("#ki-monthly-field", root);

    function mode() {
      var checked = modeRadios.filter(function (r) { return r.checked; })[0];
      return checked ? checked.value : "deposit";
    }

    function render() {
      var m = mode();
      if (principalField) principalField.hidden = m !== "deposit";
      if (monthlyField) monthlyField.hidden = m !== "savings";

      var res = C.krInterest({
        mode: m,
        principal: val($("#ki-principal", root), 10000000),
        monthly: val($("#ki-monthly", root), 500000),
        annualRatePct: val($("#ki-rate", root), 3.5),
        months: val($("#ki-months", root), 12),
        compound: $("#ki-compound", root) ? $("#ki-compound", root).checked : false,
        taxFree: $("#ki-taxfree", root) ? $("#ki-taxfree", root).checked : false
      });

      setText($("#ki-out-interest"), krw(res.interest));
      setText($("#ki-out-tax"), krw(res.tax));
      setText($("#ki-out-after"), krw(res.afterTaxInterest));
      setText($("#ki-out-maturity"), krw(res.afterTaxMaturity));
      setText($("#ki-out-contributed"), krw(res.contributed));
      setText($("#ki-out-net-rate"), pct(res.netAnnualRate, 2));
      setText($("#ki-out-months"), res.months + "개월");
      setText($("#ki-out-mode"), m === "deposit" ? "예금(거치식)" : "적금(적립식)");

      var note = $("#ki-compound-note");
      if (note) {
        note.textContent = $("#ki-compound", root) && $("#ki-compound", root).checked
          ? "복리: 이자에 이자가 다시 붙는 방식(월 복리)으로 계산합니다."
          : "단리: 원금에만 이자가 붙는 방식으로 계산합니다.";
      }

      barList($("#ki-bars"), res.contributed + res.interest, [
        ["원금·납입액", res.contributed, "bar-fill--ins", krw(res.contributed)],
        ["세후 이자", res.afterTaxInterest, "bar-fill--net", krw(res.afterTaxInterest)],
        ["이자소득세", res.tax, "bar-fill--tax", krw(res.tax)]
      ]);
    }

    modeRadios.forEach(function (r) { r.addEventListener("change", render); });
    bind(root, ["#ki-principal", "#ki-monthly", "#ki-rate", "#ki-months", "#ki-compound", "#ki-taxfree"], render);
    render();
  }

  /* ----------------------------------------- KO: 대출 원리금 상환 계산 */

  function initKoLoan() {
    var root = $("#calc-kloan");
    if (!root) return;
    var table = $("#kloan-table tbody");
    var chart = $("#kloan-chart");

    function render() {
      var mode = $("#kl-mode", root).value;
      var years = Math.max(0.5, val($("#kl-years", root), 30));
      var months = Math.round(years * 12);
      var principal = val($("#kl-principal", root), 300000000);

      var res = C.krLoan({
        principal: principal,
        annualRatePct: val($("#kl-rate", root), 4.5),
        months: months,
        mode: mode
      });

      var labels = { equalPayment: "월 상환액(원리금균등)", equalPrincipal: "첫 달 상환액(원금균등)", interestOnly: "월 이자(만기일시)" };
      setText($("#kl-out-payment-label"), labels[mode] || "월 상환액");
      setText($("#kl-out-payment"), krw(res.monthlyPayment));
      setText($("#kl-out-interest"), krw(res.totalInterest));
      setText($("#kl-out-total"), krw(res.totalPaid));
      setText($("#kl-out-last"), krw(res.lastPayment));
      setText($("#kl-out-ratio"), principal > 0 ? pct(res.totalInterest / principal) : "—");

      if (chart) {
        lineChart(chart, {
          labels: ["1년차", Math.ceil(months / 24) + "년차", Math.ceil(months / 12) + "년차"],
          series: [{ values: res.rows.map(function (r) { return r.balance; }), color: "#0f766e", fill: "rgba(15,118,110,.10)" }]
        });
      }

      if (table) {
        var step = res.years.length > 20 ? 5 : res.years.length > 10 ? 2 : 1;
        table.innerHTML = res.years.filter(function (y, i) {
          return i % step === 0 || i === res.years.length - 1;
        }).map(function (y, i, arr) {
          var prev = arr[i - 1];
          return "<tr><td>" + y.year + "년차</td><td>" + krw(y.principal) + "</td><td>" + krw(y.interest) +
            "</td><td>" + krw(y.balance) + "</td></tr>";
        }).join("");
      }
    }

    bind(root, ["#kl-principal", "#kl-rate", "#kl-years", "#kl-mode"], render);
    render();
    window.addEventListener("resize", render);
  }

  /* -------------------------------------------- JA: salary take-home */

  var yenFmt = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
  function yen(v) { return yenFmt.format(Math.round(isFinite(v) ? v : 0)) + "円"; }

  function jaPrefOptions(select) {
    if (!select) return;
    var names = Object.keys(C.JP_HEALTH);
    select.innerHTML = names.map(function (n) {
      return '<option value="' + n + '"' + (n === "東京都" ? " selected" : "") + '>' + n + "</option>";
    }).join("");
  }

  function initJaSalary() {
    var root = $("#calc-salary-ja");
    if (!root) return;
    jaPrefOptions($("#js-pref", root));

    function render() {
      var ageEl = $("input[name=js-age]:checked", root);
      var res = C.jpSalary({
        monthly: val($("#js-monthly", root), 350000),
        bonus: val($("#js-bonus", root), 0),
        pref: $("#js-pref", root) ? $("#js-pref", root).value : "東京都",
        over40: ageEl ? ageEl.value === "over40" : false,
        spouse: val($("#js-spouse", root), 0),
        dependents: val($("#js-deps", root), 0)
      });

      setText($("#js-out-net"), yen(res.monthlyNet));
      setText($("#js-out-net-annual"), "年間の手取り " + yen(res.net));
      setText($("#js-out-gross"), yen(res.gross));
      setText($("#js-out-ins"), yen(res.insuranceAnnual));
      setText($("#js-out-tax"), yen(res.totalTax));
      setText($("#js-out-eff"), pct(res.effectiveRate));
      setText($("#js-std"), yen(res.standardMonthly));
      setText($("#js-health"), yen(res.healthMonthly) + " / 月");
      setText($("#js-pension"), yen(res.pensionMonthly) + " / 月");
      setText($("#js-employ"), yen(res.employMonthly) + " / 月");
      setText($("#js-ins-monthly"), yen(res.insuranceMonthly) + " / 月");
      setText($("#js-ins-total"), yen(res.insuranceAnnual));
      setText($("#js-salary-deduction"), yen(res.salaryDeduction));
      setText($("#js-salary-income"), yen(res.salaryIncome));
      setText($("#js-basic"), yen(res.basicDeduction));
      setText($("#js-other-deductions"), yen(res.otherDeductions));
      setText($("#js-deduct-total"), yen(res.insuranceAnnual + res.basicDeduction + res.otherDeductions));
      setText($("#js-taxable"), yen(res.taxable));
      setText($("#js-income-tax"), yen(res.incomeTax));
      setText($("#js-resident-tax"), yen(res.residentTax));
      setText($("#js-rate-note"), res.pref + "の健康保険料率 " + res.healthRate.toFixed(2) + "％で計算");

      barList($("#js-bars"), res.gross, [
        ["手取り", res.net, "bar-fill--net", yen(res.net)],
        ["社会保険料", res.insuranceAnnual, "bar-fill--ins", yen(res.insuranceAnnual)],
        ["所得税・住民税", res.totalTax, "bar-fill--tax", yen(res.totalTax)]
      ]);
    }
    bind(root, ["#js-monthly", "#js-bonus", "#js-pref", "#js-spouse", "#js-deps"], render);
    $all("input[name=js-age]", root).forEach(function (el) { el.addEventListener("change", render); });
    render();
  }

  /* ------------------------------------------ JA: freelance take-home */

  function initJaFreelance() {
    var root = $("#calc-freelance-ja");
    if (!root) return;

    function render() {
      var blueEl = $("#jf-blue", root);
      var res = C.jpFreelance({
        revenue: val($("#jf-revenue", root), 6000000),
        expenses: val($("#jf-expenses", root), 1500000),
        blue: blueEl ? blueEl.checked : true,
        kokuho: val($("#jf-kokuho", root), 240000),
        dependents: val($("#jf-deps", root), 0)
      });

      setText($("#jf-out-net"), yen(res.net));
      setText($("#jf-out-monthly"), yen(res.monthlyNet));
      setText($("#jf-out-rate"), pct(res.takeHomeRate));
      setText($("#jf-revenue-out"), yen(res.revenue));
      setText($("#jf-expenses-out"), yen(res.expenses));
      setText($("#jf-pension"), yen(res.pension));
      setText($("#jf-kokuho-out"), yen(res.kokuho));
      setText($("#jf-social-out"), yen(res.socialInsurance));
      setText($("#jf-business"), yen(res.businessIncome));
      setText($("#jf-blue-deduction"), yen(res.blueDeduction));
      setText($("#jf-social"), yen(res.socialInsurance));
      setText($("#jf-basic"), yen(res.basicDeduction));
      setText($("#jf-taxable"), yen(res.taxable));
      setText($("#jf-income-tax"), yen(res.incomeTax));
      setText($("#jf-resident"), yen(res.residentTax));
      setText($("#jf-tax-total"), yen(res.totalTax));
      setText($("#jf-setaside"), yen(res.setAside));
      setText($("#jf-tax-rate"), pct(res.effectiveTaxRate));

      barList($("#jf-bars"), res.revenue, [
        ["手取り", res.net, "bar-fill--net", yen(res.net)],
        ["経費", res.expenses, "bar-fill--ins", yen(res.expenses)],
        ["所得税・住民税", res.totalTax, "bar-fill--tax", yen(res.totalTax)],
        ["年金・国保", res.socialInsurance, "bar-fill--ins", yen(res.socialInsurance)]
      ]);
    }
    bind(root, ["#jf-revenue", "#jf-expenses", "#jf-blue", "#jf-kokuho", "#jf-deps"], render);
    render();
  }

  /* --------------------------------------------- JA: compound interest */

  function initJaCompound() {
    var root = $("#calc-compound-ja");
    if (!root) return;

    function render() {
      var compEl = $("#jc-comp", root);
      var timingEl = $("#jc-timing", root);
      var res = C.compound({
        principal: val($("#jc-principal", root), 1000000),
        monthly: val($("#jc-monthly", root), 30000),
        annualRatePct: val($("#jc-rate", root), 3),
        years: val($("#jc-years", root), 20),
        compPerYear: compEl ? C.num(compEl.value, 12) : 12,
        timing: timingEl ? timingEl.value : "end",
        inflationPct: val($("#jc-inflation", root), 0)
      });

      setText($("#jc-out-fv"), yen(res.futureValue));
      setText($("#jc-out-contributed"), yen(res.contributed));
      setText($("#jc-out-interest"), yen(res.interest));
      setText($("#jc-out-real"), yen(res.realValue));
      setText($("#jc-out-multiple"), res.multiple.toFixed(2) + "倍");
      setText($("#jc-out-eff"), pct(res.effectiveAnnualRate, 2));

      var series = res.schedule.map(function (s) { return s.balance; });
      var contributed = res.schedule.map(function (s) { return s.contributed; });
      lineChart($("#jc-chart", root), {
        series: [
          { values: series, color: "#0f766e", fill: "rgba(15,118,110,.10)" },
          { values: contributed, color: "#94a3b8" }
        ],
        labels: ["0年", Math.round(res.years / 2) + "年", res.years + "年"]
      });

      var tbody = $("#jc-table tbody", root);
      if (tbody) {
        var rows = [];
        var step = Math.max(1, Math.round(res.years / 10));
        res.schedule.forEach(function (s) {
          if (s.year % step !== 0 && s.year !== res.years) return;
          rows.push("<tr><td>" + s.year + "年</td><td>" + yen(s.contributed) + "</td><td>" + yen(s.interest) +
            "</td><td>" + yen(s.balance) + "</td></tr>");
        });
        tbody.innerHTML = rows.join("");
      }
    }
    bind(root, ["#jc-principal", "#jc-monthly", "#jc-rate", "#jc-years", "#jc-comp", "#jc-timing", "#jc-inflation"], render);
    window.addEventListener("resize", render);
    render();
  }

  /* --------------------------------------------------- JA: loan repayment */

  function initJaLoan() {
    var root = $("#calc-loan-ja");
    if (!root) return;

    function render() {
      var modeEl = $("input[name=jl-mode]:checked", root);
      var mode = modeEl ? modeEl.value : "equalPayment";
      var principal = val($("#jl-principal", root), 30000000);
      var res = C.jpLoan({
        principal: principal,
        annualRatePct: val($("#jl-rate", root), 1.5),
        years: val($("#jl-years", root), 35),
        mode: mode
      });

      setText($("#jl-out-payment-label"), mode === "equalPayment" ? "毎月の返済額（元利均等）" : "初回の返済額（元金均等）");
      setText($("#jl-out-payment"), yen(res.monthlyPayment));
      setText($("#jl-out-interest"), yen(res.totalInterest));
      setText($("#jl-out-total"), yen(res.totalPaid));
      setText($("#jl-out-last"), yen(res.lastPayment));
      setText($("#jl-out-ratio"), principal > 0 ? pct(res.totalInterest / principal) : "—");
      setText($("#jl-out-months"), res.months + "回");

      var balances = res.years.map(function (y) { return y.balance; });
      lineChart($("#jl-chart", root), {
        series: [{ values: balances, color: "#0f766e", fill: "rgba(15,118,110,.10)" }],
        labels: ["1年目", Math.ceil(res.years.length / 2) + "年目", res.years.length + "年目"]
      });

      var tbody = $("#jl-table tbody", root);
      if (tbody) {
        var rows = [];
        var step = Math.max(1, Math.round(res.years.length / 12));
        res.years.forEach(function (y, idx) {
          if (idx !== 0 && (idx + 1) % step !== 0 && idx !== res.years.length - 1) return;
          rows.push("<tr><td>" + y.year + "年目</td><td>" + yen(y.principal) + "</td><td>" + yen(y.interest) +
            "</td><td>" + yen(y.balance) + "</td></tr>");
        });
        tbody.innerHTML = rows.join("");
      }
    }
    bind(root, ["#jl-principal", "#jl-rate", "#jl-years"], render);
    $all("input[name=jl-mode]", root).forEach(function (el) { el.addEventListener("change", render); });
    window.addEventListener("resize", render);
    render();
  }

  /* --------------------------------------------------------------- boot */

  function boot() {
    initEnSalary();
    initEnCompound();
    initEnFreelance();
    initEnLoan();
    initKoSalary();
    initKoFreelance();
    initKoInterest();
    initKoLoan();
    initJaSalary();
    initJaFreelance();
    initJaCompound();
    initJaLoan();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
