/* PayCalc — calculation engine (no dependencies).
 * Every number a page shows comes from this file, so the same code that runs in
 * the browser is what the test suite checks.
 *
 * Parameters are the 2026 tax year: Korean 4대보험 / 소득세 (2026년 귀속) and
 * US federal brackets, standard deduction and FICA (IRS Rev. Proc. 2025-32,
 * SSA 2026 wage base). See each page's "Assumptions" note for the full list.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Calc = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var C = {};

  /* ---------------------------------------------------------------- helpers */

  C.clamp = function (v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  };

  // Won amounts are truncated; the epsilon avoids binary-float surprises
  // (3,300,000 × 0.009 must be 29,700, not 29,699.999…).
  C.floorWon = function (v) { return Math.floor(v + 1e-6); };

  C.num = function (v, fallback) {
    var n = typeof v === "number" ? v : parseFloat(String(v).replace(/[, ]/g, ""));
    return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
  };

  // An annuity factor: present value of 1 per period for n periods at rate r.
  C.pvFactor = function (r, n) {
    if (r === 0) return n;
    return (1 - Math.pow(1 + r, -n)) / r;
  };

  /* ------------------------------------------------------- 2026 tax tables */

  // US federal ordinary income brackets for tax year 2026 (IRS Rev. Proc. 2025-32).
  C.US_BRACKETS = {
    single: [[12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24],
             [256225, 0.32], [640600, 0.35], [Infinity, 0.37]],
    mfj:    [[24800, 0.10], [100800, 0.12], [211400, 0.22], [403550, 0.24],
             [512450, 0.32], [768700, 0.35], [Infinity, 0.37]],
    hoh:    [[17700, 0.10], [67450, 0.12], [105700, 0.22], [201750, 0.24],
             [256200, 0.32], [640600, 0.35], [Infinity, 0.37]]
  };

  C.US_STANDARD_DEDUCTION = { single: 16100, mfj: 32200, hoh: 24150 };
  C.US_SS_WAGE_BASE = 184500;      // Social Security taxable maximum, 2026
  C.US_SS_RATE = 0.062;            // employee share, OASDI
  C.US_MEDICARE_RATE = 0.0145;     // employee share, HI
  C.US_401K_LIMIT = 24500;         // elective deferral limit, 2026

  C.usTax = function (taxable, status) {
    var brackets = C.US_BRACKETS[status] || C.US_BRACKETS.single;
    if (!(taxable > 0)) return 0;
    var tax = 0, lower = 0;
    for (var i = 0; i < brackets.length; i++) {
      var upper = brackets[i][0], rate = brackets[i][1];
      if (taxable > upper) {
        tax += (upper - lower) * rate;
        lower = upper;
      } else {
        tax += (taxable - lower) * rate;
        break;
      }
    }
    return tax;
  };

  // Korean comprehensive income tax (소득세법 제55조), 2026 귀속. Returns 산출세액.
  C.KR_BRACKETS = [
    [14000000, 0.06, 0],
    [50000000, 0.15, 1260000],
    [88000000, 0.24, 5760000],
    [150000000, 0.35, 15440000],
    [300000000, 0.38, 19940000],
    [500000000, 0.40, 25940000],
    [1000000000, 0.42, 35940000],
    [Infinity, 0.45, 65940000]
  ];

  C.krTax = function (base) {
    if (!(base > 0)) return 0;
    for (var i = 0; i < C.KR_BRACKETS.length; i++) {
      var b = C.KR_BRACKETS[i];
      if (base <= b[0]) return base * b[1] - b[2];
    }
    return 0;
  };

  // 2026 Korean social insurance rates (employee share) and bases.
  C.KR_RATES = {
    pension: 0.0475,        // 국민연금 근로자 4.75% (2026년 총 9.5%)
    health: 0.03595,        // 건강보험 근로자 3.595% (총 7.19%)
    ltcOfHealth: 0.1314,    // 장기요양 = 건강보험료 × 13.14%
    employment: 0.009,      // 고용보험 실업급여 근로자 0.9%
    pensionMinBase: 410000, // 기준소득월액 하한
    pensionMaxBase: 6590000 // 기준소득월액 상한 (2026.7~2027.6)
  };

  /* ------------------------------------------- Korean income tax deductions */

  // 근로소득공제 (소득세법 제47조)
  C.krEarnedIncomeDeduction = function (gross) {
    var d;
    if (gross <= 5000000) d = gross * 0.70;
    else if (gross <= 15000000) d = 3500000 + (gross - 5000000) * 0.40;
    else if (gross <= 45000000) d = 7500000 + (gross - 15000000) * 0.15;
    else if (gross <= 100000000) d = 12000000 + (gross - 45000000) * 0.05;
    else d = 14750000 + (gross - 100000000) * 0.02;
    return Math.min(d, 20000000); // 한도 2,000만원
  };

  // 근로소득세액공제 (소득세법 제59조) — 산출세액 기준 55%/30% + 총급여 한도
  C.krEarnedIncomeTaxCredit = function (computedTax, gross) {
    var credit;
    if (computedTax <= 1300000) credit = computedTax * 0.55;
    else credit = 715000 + (computedTax - 1300000) * 0.30;

    var limit;
    if (gross <= 33000000) limit = 740000;
    else if (gross <= 70000000) limit = Math.max(660000, 740000 - (gross - 33000000) * 0.008);
    else if (gross <= 120000000) limit = Math.max(500000, 660000 - (gross - 70000000) * 0.5 * 0.008);
    else limit = Math.max(200000, 500000 - (gross - 120000000) * 0.5 * 0.008);

    return Math.min(credit, limit);
  };

  /* --------------------------------------------- 1. salary / hourly (global) */

  /**
   * Convert between pay bases.
   * opts: { basis: 'hourly'|'annual', amount, hoursPerWeek, weeksPerYear, daysPerWeek }
   */
  C.salaryConvert = function (opts) {
    var o = opts || {};
    var amount = Math.max(0, C.num(o.amount));
    var hpw = C.clamp(C.num(o.hoursPerWeek, 40), 1, 168);
    var wpy = C.clamp(C.num(o.weeksPerYear, 52), 1, 53);
    var dpw = C.clamp(C.num(o.daysPerWeek, 5), 1, 7);

    var hourly = o.basis === "annual" ? amount / (hpw * wpy) : amount;
    var annual = hourly * hpw * wpy;
    return {
      hourly: hourly,
      daily: hourly * (hpw / dpw),
      weekly: hourly * hpw,
      biweekly: hourly * hpw * 2,
      semiMonthly: annual / 24,
      monthly: annual / 12,
      annual: annual,
      hoursPerYear: hpw * wpy
    };
  };

  /**
   * US take-home estimate for a salaried employee (2026 federal rules).
   * opts: { annualGross, filingStatus, stateRatePct, deferralPct, healthPremiumAnnual }
   */
  C.usTakeHome = function (opts) {
    var o = opts || {};
    var gross = Math.max(0, C.num(o.annualGross));
    var status = C.US_BRACKETS[o.filingStatus] ? o.filingStatus : "single";
    var stateRate = C.clamp(C.num(o.stateRatePct, 0), 0, 20) / 100;

    var deferral = Math.min(gross * C.clamp(C.num(o.deferralPct, 0), 0, 100) / 100, C.US_401K_LIMIT);
    var premium = C.clamp(C.num(o.healthPremiumAnnual, 0), 0, gross);

    var ficaWages = Math.max(0, gross - deferral - premium);
    var socialSecurity = C.US_SS_RATE * Math.min(ficaWages, C.US_SS_WAGE_BASE);
    var medicare = C.US_MEDICARE_RATE * ficaWages;

    var taxableIncome = Math.max(0, ficaWages - C.US_STANDARD_DEDUCTION[status]);
    var federalTax = C.usTax(taxableIncome, status);
    var stateTax = ficaWages * stateRate;

    var net = gross - deferral - premium - socialSecurity - medicare - federalTax - stateTax;
    return {
      gross: gross,
      deferral: deferral,
      premium: premium,
      taxableIncome: taxableIncome,
      federalTax: federalTax,
      socialSecurity: socialSecurity,
      medicare: medicare,
      fica: socialSecurity + medicare,
      stateTax: stateTax,
      net: net,
      monthlyNet: net / 12,
      biweeklyNet: net / 26,
      effectiveRate: gross > 0 ? 1 - net / gross : 0
    };
  };

  /* --------------------------------------- 2. compound interest / retirement */

  /**
   * Month-by-month compounding so contribution timing and any compounding
   * frequency can be mixed exactly.
   * opts: { principal, monthly, annualRatePct, years, compPerYear, timing,
   *         inflationPct, annualStepPct }
   */
  C.compound = function (opts) {
    var o = opts || {};
    var principal = Math.max(0, C.num(o.principal));
    var monthly = Math.max(0, C.num(o.monthly));
    var ratePct = C.num(o.annualRatePct);
    var years = C.clamp(C.num(o.years, 10), 0, 80);
    var n = C.clamp(C.num(o.compPerYear, 12), 1, 365);
    var timing = o.timing === "begin" ? "begin" : "end";
    var inflation = C.num(o.inflationPct, 0) / 100;
    var stepPct = C.num(o.annualStepPct, 0) / 100;

    var months = Math.round(years * 12);
    var monthlyRate = Math.pow(1 + ratePct / 100 / n, n / 12) - 1;

    var balance = principal;
    var contributed = principal;
    var schedule = [{ year: 0, balance: balance, contributed: contributed, interest: 0 }];
    var contribution = monthly;

    for (var m = 1; m <= months; m++) {
      if (timing === "begin") {
        balance += contribution;
        contributed += contribution;
        balance *= 1 + monthlyRate;
      } else {
        balance *= 1 + monthlyRate;
        balance += contribution;
        contributed += contribution;
      }
      if (m % 12 === 0) {
        schedule.push({
          year: m / 12,
          balance: balance,
          contributed: contributed,
          interest: balance - contributed
        });
        contribution = contribution * (1 + stepPct);
      }
    }

    var interest = balance - contributed;
    var realBalance = inflation > 0 ? balance / Math.pow(1 + inflation, years) : balance;
    return {
      futureValue: balance,
      contributed: contributed,
      interest: interest,
      realValue: realBalance,
      years: years,
      months: months,
      effectiveAnnualRate: Math.pow(1 + monthlyRate, 12) - 1,
      schedule: schedule,
      multiple: contributed > 0 ? balance / contributed : 0
    };
  };

  /* ----------------------------------------------- 3. freelance / contractor */

  /**
   * US self-employment take-home on a 1099 / Schedule C basis.
   * opts: { gross, expenses, filingStatus, stateRatePct }
   */
  C.freelanceTakeHome = function (opts) {
    var o = opts || {};
    var gross = Math.max(0, C.num(o.gross));
    var expenses = C.clamp(C.num(o.expenses), 0, Math.max(gross, 0));
    var status = C.US_BRACKETS[o.filingStatus] ? o.filingStatus : "single";
    var stateRate = C.clamp(C.num(o.stateRatePct, 0), 0, 20) / 100;

    var netProfit = Math.max(0, gross - expenses);
    var seBase = netProfit * 0.9235;                       // 92.35% of net profit
    var socialSecurity = 0.124 * Math.min(seBase, C.US_SS_WAGE_BASE);
    var medicare = 0.029 * seBase;
    var seTax = socialSecurity + medicare;

    var agi = Math.max(0, netProfit - seTax / 2);
    var taxable = Math.max(0, agi - C.US_STANDARD_DEDUCTION[status]);
    var federalTax = C.usTax(taxable, status);
    var stateTax = agi * stateRate;

    var net = gross - expenses - seTax - federalTax - stateTax;
    return {
      gross: gross,
      expenses: expenses,
      netProfit: netProfit,
      seTax: seTax,
      seDeduction: seTax / 2,
      agi: agi,
      taxable: taxable,
      federalTax: federalTax,
      stateTax: stateTax,
      totalTax: seTax + federalTax + stateTax,
      net: net,
      monthlyNet: net / 12,
      effectiveRate: gross > 0 ? (gross - net) / gross : 0,
      quarterlySetAside: (seTax + federalTax + stateTax) / 4
    };
  };

  /**
   * Rate builder: gross and hourly rate needed to keep a target net income.
   * Solves gross by bisection against freelanceTakeHome (exact, not a flat %).
   */
  C.freelanceRate = function (opts) {
    var o = opts || {};
    var targetNet = Math.max(0, C.num(o.targetNet));
    var expenses = Math.max(0, C.num(o.expenses));
    var hoursPerWeek = C.clamp(C.num(o.billableHoursPerWeek, 25), 1, 80);
    var weeksPerYear = C.clamp(C.num(o.weeksPerYear, 48), 1, 52);

    var billableHours = hoursPerWeek * weeksPerYear;
    var lo = 0, hi = Math.max(1000, (targetNet + expenses) * 4);
    for (var i = 0; i < 80; i++) {
      var mid = (lo + hi) / 2;
      var res = C.freelanceTakeHome({
        gross: mid,
        expenses: expenses,
        filingStatus: o.filingStatus,
        stateRatePct: o.stateRatePct
      });
      if (res.net < targetNet) lo = mid; else hi = mid;
    }
    var gross = hi;
    var result = C.freelanceTakeHome({
      gross: gross,
      expenses: expenses,
      filingStatus: o.filingStatus,
      stateRatePct: o.stateRatePct
    });
    return {
      gross: gross,
      hourlyRate: billableHours > 0 ? gross / billableHours : 0,
      monthlyGross: gross / 12,
      billableHours: billableHours,
      expenses: expenses,
      reservedForTax: result.totalTax,
      net: result.net,
      detail: result
    };
  };

  /* ------------------------------------------- 4. loan / mortgage (globally) */

  /**
   * Fixed-rate amortising loan with optional extra monthly payment.
   * opts: { principal, annualRatePct, months, extraMonthly }
   */
  C.loan = function (opts) {
    var o = opts || {};
    var principal = Math.max(0, C.num(o.principal));
    var months = Math.max(1, Math.round(C.num(o.months, 360)));
    var rate = Math.max(0, C.num(o.annualRatePct)) / 1200;
    var extra = Math.max(0, C.num(o.extraMonthly));

    var payment = rate === 0 ? principal / months : principal / C.pvFactor(rate, months);

    var balance = principal;
    var totalInterest = 0;
    var totalPaid = 0;
    var monthlyRows = [];
    var m = 0;
    while (balance > 0.005 && m < months * 3) {
      m++;
      var interest = balance * rate;
      var principalPart = Math.min(payment - interest + extra, balance);
      if (principalPart < 0) principalPart = 0;
      var pay = interest + principalPart;
      balance -= principalPart;
      totalInterest += interest;
      totalPaid += pay;
      monthlyRows.push({ month: m, interest: interest, principal: principalPart, balance: balance, payment: pay });
      if (pay <= interest && extra === 0) break; // non-amortising guard
    }

    var basePayment = payment;
    return {
      payment: basePayment,
      paymentWithExtra: basePayment + extra,
      totalInterest: totalInterest,
      totalPaid: totalPaid,
      payoffMonths: monthlyRows.length,
      monthlyRows: monthlyRows,
      scheduledMonths: months
    };
  };

  /**
   * Yearly summary of a loan schedule + interest saved by extra payments.
   */
  C.loanSummary = function (opts) {
    var base = C.loan({ principal: opts.principal, annualRatePct: opts.annualRatePct, months: opts.months });
    var withExtra = C.loan({
      principal: opts.principal,
      annualRatePct: opts.annualRatePct,
      months: opts.months,
      extraMonthly: opts.extraMonthly
    });
    var years = [];
    var cur = { year: 1, principal: 0, interest: 0, balance: withExtra.monthlyRows.length ? 0 : 0 };
    withExtra.monthlyRows.forEach(function (row, idx) {
      if (idx > 0 && idx % 12 === 0) {
        years.push(cur);
        cur = { year: cur.year + 1, principal: 0, interest: 0, balance: 0 };
      }
      cur.principal += row.principal;
      cur.interest += row.interest;
      cur.balance = row.balance;
    });
    if (withExtra.monthlyRows.length) years.push(cur);

    return {
      base: base,
      withExtra: withExtra,
      years: years,
      interestSaved: Math.max(0, base.totalInterest - withExtra.totalInterest),
      monthsSaved: Math.max(0, base.payoffMonths - withExtra.payoffMonths)
    };
  };

  /* ------------------------------------ 5. Korean salary (연봉 실수령액 2026) */

  /**
   * opts: { monthlyGross, mealAllowance, bonusAnnual, dependents, includeMeal }
   * Returns per-month and per-year figures for a regular employee.
   */
  C.krSalary = function (opts) {
    var o = opts || {};
    var gross = Math.max(0, C.num(o.monthlyGross));
    var bonus = Math.max(0, C.num(o.bonusAnnual));
    var dependents = Math.max(1, Math.round(C.num(o.dependents, 1)));
    var meal = o.includeMeal === false ? 0 : C.clamp(C.num(o.mealAllowance, 0), 0, 200000);

    var taxableMonthly = Math.max(0, gross - meal);
    var annualSalary = taxableMonthly * 12 + bonus;

    // 4대보험 (근로자 부담) — 보수월액 기준, 원 단위 절사
    var pensionBase = taxableMonthly > 0
      ? C.clamp(taxableMonthly, C.KR_RATES.pensionMinBase, C.KR_RATES.pensionMaxBase)
      : 0;
    var pension = C.floorWon(pensionBase * C.KR_RATES.pension);
    var health = C.floorWon(taxableMonthly * C.KR_RATES.health);
    // 장기요양보험료 = 건강보험료 × 13.14%, 10원 단위 절사
    var ltc = C.floorWon(health * C.KR_RATES.ltcOfHealth / 10) * 10;
    var employment = C.floorWon(taxableMonthly * C.KR_RATES.employment);

    var pensionYear = pension * 12;
    var healthYear = health * 12;
    var ltcYear = ltc * 12;
    var employmentYear = employment * 12;

    var earnedDeduction = C.krEarnedIncomeDeduction(annualSalary);
    var earnedIncome = Math.max(0, annualSalary - earnedDeduction);
    var basicDeduction = 1500000 * dependents;

    // Option A: standard tax credit (no itemised insurance deduction)
    var baseA = Math.max(0, earnedIncome - basicDeduction - pensionYear);
    var taxA = C.krTax(baseA);
    var creditA = C.krEarnedIncomeTaxCredit(taxA, annualSalary) + 130000;

    // Option B: health/LTC/employment contributions as special income deduction
    var baseB = Math.max(0, earnedIncome - basicDeduction - pensionYear - healthYear - ltcYear - employmentYear);
    var taxB = C.krTax(baseB);
    var creditB = C.krEarnedIncomeTaxCredit(taxB, annualSalary);

    var decidedA = Math.max(0, taxA - creditA);
    var decidedB = Math.max(0, taxB - creditB);
    var useB = decidedB < decidedA;

    var decidedTax = useB ? decidedB : decidedA;
    var localTax = Math.round(decidedTax * 0.1);
    var annualIncomeTax = decidedTax + localTax;

    var monthlyIncomeTax = Math.round(decidedTax / 12);
    var monthlyLocalTax = Math.round(localTax / 12);
    var monthlyInsurance = pension + health + ltc + employment;
    var monthlyDeductions = monthlyInsurance + monthlyIncomeTax + monthlyLocalTax;
    var netMonthly = Math.max(0, gross - monthlyDeductions);

    return {
      gross: gross,
      mealAllowance: meal,
      taxableMonthly: taxableMonthly,
      annualSalary: annualSalary + meal * 12,
      annualTaxableSalary: annualSalary,
      pension: pension,
      health: health,
      ltc: ltc,
      employment: employment,
      insuranceTotal: monthlyInsurance,
      incomeTax: monthlyIncomeTax,
      localTax: monthlyLocalTax,
      deductions: monthlyDeductions,
      net: netMonthly,
      netAnnual: netMonthly * 12,
      annualIncomeTax: annualIncomeTax,
      taxableBase: useB ? baseB : baseA,
      effectiveRate: gross > 0 ? monthlyDeductions / gross : 0,
      usedSpecialDeduction: useB
    };
  };

  /* ------------------- 6. Korean freelance withholding & comprehensive tax */

  /**
   * 원천징수대상 사업소득 세율 (소득세법 제129조 제1항 제3호, 법률 제22151호, 2026.12.22 공포).
   * 2027.1.1 이후 지급분부터 일반 인적용역은 소득세 2% + 지방소득세 0.2% = 2.2%.
   * opts: { year: 2026|2027 (지급연도), retained: true when the 3% rate stays
   *         (의료보건용역·보험모집인·방문판매원·음료품 계약배달 판매원) }
   */
  C.krFreelanceWithholding = function (opts) {
    var o = opts || {};
    var year = C.num(o.year, 2026) >= 2027 ? 2027 : 2026;
    var reduced = year === 2027 && !o.retained;
    var incomeRate = reduced ? 0.02 : 0.03;
    var localRate = incomeRate / 10; // 개인지방소득세 = 소득세의 10%
    return {
      year: year,
      reduced: reduced,
      incomeRate: incomeRate,
      localRate: localRate,
      totalRate: incomeRate + localRate
    };
  };

  /**
   * opts: { revenue, expensePct, expenses, dependents, pensionAnnual,
   *         standardCredit, year, retained }
   * year/retained pick the withholding rate that applies to the payment date.
   * The 3.3% and 2.2% amounts are always returned side by side so the page can
   * show what the 2027 change is worth on the same revenue.
   */
  C.krFreelance = function (opts) {
    var o = opts || {};
    var revenue = Math.max(0, C.num(o.revenue));
    var expenses = o.expenses !== undefined && o.expenses !== ""
      ? Math.max(0, C.num(o.expenses))
      : revenue * C.clamp(C.num(o.expensePct, 60), 0, 100) / 100;
    var dependents = Math.max(1, Math.round(C.num(o.dependents, 1)));
    var pensionAnnual = Math.max(0, C.num(o.pensionAnnual, 0));
    var standardCredit = o.standardCredit === false ? 0 : 130000;

    var businessIncome = Math.max(0, revenue - expenses);

    // Withholding (소득세 + 지방소득세) at the rate for the payment date.
    function withheldAt(rates) {
      var incomeTax = C.floorWon(revenue * rates.incomeRate);
      var localTax = C.floorWon(revenue * rates.localRate);
      return { income: incomeTax, local: localTax, total: incomeTax + localTax };
    }
    var rates = C.krFreelanceWithholding({ year: o.year, retained: o.retained });
    var at33 = withheldAt(C.krFreelanceWithholding({ year: 2026 }));
    var at22 = withheldAt(C.krFreelanceWithholding({ year: 2027 }));
    var w = withheldAt(rates);
    var withheldIncomeTax = w.income;
    var withheldLocalTax = w.local;
    var withheld = w.total;

    var base = Math.max(0, businessIncome - 1500000 * dependents - pensionAnnual);
    var computedTax = Math.round(C.krTax(base));
    var decidedTax = Math.max(0, computedTax - standardCredit);
    var localTax = Math.round(decidedTax * 0.1);
    var totalTax = decidedTax + localTax;

    var balance = withheld - totalTax; // positive = refund, negative = extra due
    return {
      revenue: revenue,
      expenses: expenses,
      businessIncome: businessIncome,
      year: rates.year,
      retained: !!o.retained && rates.year === 2027,
      withholdingRates: rates,
      withheld: withheld,
      withheldIncomeTax: withheldIncomeTax,
      withheldLocalTax: withheldLocalTax,
      withheldAt33: at33.total,
      withheldAt22: at22.total,
      takeHomeAfterWithholding: revenue - withheld,
      takeHomeAt33: revenue - at33.total,
      takeHomeAt22: revenue - at22.total,
      // 3.3% → 2.2% on the same revenue: the extra cash kept when paid in 2027.
      withholdingDifference: at33.total - at22.total,
      taxableBase: base,
      computedTax: computedTax,
      decidedTax: decidedTax,
      localTax: localTax,
      totalTax: totalTax,
      refund: balance,
      net: businessIncome - totalTax,
      monthlyNet: (businessIncome - totalTax) / 12,
      effectiveRate: revenue > 0 ? totalTax / revenue : 0,
      withholdingRate: revenue > 0 ? withheld / revenue : 0
    };
  };

  /* ------------------------------- 7. Korean deposit / savings interest */

  /**
   * opts: { mode: 'deposit'|'savings', principal, monthly, annualRatePct,
   *         months, compound, taxRatePct, taxFree }
   */
  C.krInterest = function (opts) {
    var o = opts || {};
    var mode = o.mode === "savings" ? "savings" : "deposit";
    var principal = Math.max(0, C.num(o.principal));
    var monthly = Math.max(0, C.num(o.monthly));
    var rate = Math.max(0, C.num(o.annualRatePct)) / 100;
    var months = Math.max(1, Math.round(C.num(o.months, 12)));
    var compound = !!o.compound;
    var taxRate = o.taxFree ? 0 : C.clamp(C.num(o.taxRatePct, 15.4), 0, 100) / 100;

    var interest = 0, contributed = 0;
    var monthlyRate = rate / 12;

    if (mode === "deposit") {
      contributed = principal;
      interest = compound
        ? principal * (Math.pow(1 + monthlyRate, months) - 1)
        : principal * rate * (months / 12);
    } else {
      contributed = monthly * months;
      if (compound) {
        var balance = 0;
        for (var i = 0; i < months; i++) {
          balance = (balance + monthly) * (1 + monthlyRate);
        }
        interest = balance - contributed;
      } else {
        // Each instalment earns simple interest for the months it stays deposited.
        interest = monthly * monthlyRate * months * (months + 1) / 2;
      }
    }

    var tax = interest * taxRate;
    var afterTaxInterest = interest - tax;
    var maturity = contributed + interest;
    var afterTaxMaturity = contributed + afterTaxInterest;
    // Annualised return actually kept after tax
    var netRate = contributed > 0 ? (afterTaxInterest / contributed) * (12 / months) : 0;

    return {
      mode: mode,
      contributed: contributed,
      interest: interest,
      tax: tax,
      afterTaxInterest: afterTaxInterest,
      maturity: maturity,
      afterTaxMaturity: afterTaxMaturity,
      netAnnualRate: netRate,
      months: months
    };
  };

  /* --------------------------------- 8. Korean loan repayment schedules */

  /**
   * opts: { principal, annualRatePct, months, mode }
   * mode: 'equalPayment' (원리금균등) | 'equalPrincipal' (원금균등) | 'interestOnly' (만기일시)
   */
  C.krLoan = function (opts) {
    var o = opts || {};
    var principal = Math.max(0, C.num(o.principal));
    var months = Math.max(1, Math.round(C.num(o.months, 360)));
    var rate = Math.max(0, C.num(o.annualRatePct)) / 1200;
    var mode = o.mode || "equalPayment";

    var rows = [];
    var balance = principal;
    var totalInterest = 0;
    var totalPaid = 0;
    var firstPayment = 0;

    if (mode === "equalPayment") {
      var payment = rate === 0 ? principal / months : principal / C.pvFactor(rate, months);
      firstPayment = payment;
      for (var i = 1; i <= months; i++) {
        var interest = balance * rate;
        var principalPart = Math.min(payment - interest, balance);
        balance -= principalPart;
        totalInterest += interest;
        totalPaid += principalPart + interest;
        rows.push({ n: i, payment: principalPart + interest, principal: principalPart, interest: interest, balance: Math.max(0, balance) });
      }
    } else if (mode === "equalPrincipal") {
      var principalPart2 = principal / months;
      for (var j = 1; j <= months; j++) {
        var interest2 = balance * rate;
        var pay2 = principalPart2 + interest2;
        if (j === 1) firstPayment = pay2;
        balance -= principalPart2;
        totalInterest += interest2;
        totalPaid += pay2;
        rows.push({ n: j, payment: pay2, principal: principalPart2, interest: interest2, balance: Math.max(0, balance) });
      }
    } else { // interestOnly — 만기일시상환
      var interest3 = principal * rate;
      firstPayment = interest3;
      for (var k = 1; k <= months; k++) {
        var pay3 = interest3;
        var principalPart3 = 0;
        if (k === months) {
          pay3 = principal + interest3;
          principalPart3 = principal;
        }
        totalInterest += interest3;
        totalPaid += pay3;
        rows.push({ n: k, payment: pay3, principal: principalPart3, interest: interest3, balance: k === months ? 0 : principal });
      }
    }

    // yearly aggregation
    var years = [];
    var cur = { year: 1, principal: 0, interest: 0, balance: principal };
    rows.forEach(function (row, idx) {
      if (idx > 0 && idx % 12 === 0) {
        years.push(cur);
        cur = { year: cur.year + 1, principal: 0, interest: 0, balance: row.balance };
      }
      cur.principal += row.principal;
      cur.interest += row.interest;
      cur.balance = row.balance;
    });
    if (rows.length) years.push(cur);

    return {
      mode: mode,
      monthlyPayment: firstPayment,
      totalInterest: totalInterest,
      totalPaid: totalPaid,
      months: months,
      rows: rows,
      years: years,
      lastPayment: rows.length ? rows[rows.length - 1].payment : 0
    };
  };

  /* ============================== Japanese figures (2026 / 令和8年度) ====== */

  // 所得税の速算表（令和8年分・国税庁 No.2260）: [課税所得の上限, 税率, 控除額]
  C.JP_BRACKETS = [
    [1949000, 0.05, 0],
    [3299000, 0.10, 97500],
    [6949000, 0.20, 427500],
    [8999000, 0.23, 636000],
    [17999000, 0.33, 1536000],
    [39999000, 0.40, 2796000],
    [Infinity, 0.45, 4796000]
  ];

  C.jpTax = function (taxable) {
    if (!(taxable > 0)) return 0;
    for (var i = 0; i < C.JP_BRACKETS.length; i++) {
      var b = C.JP_BRACKETS[i];
      if (taxable <= b[0]) return Math.max(0, taxable * b[1] - b[2]);
    }
    return 0;
  };

  // 復興特別所得税（基準所得税額の2.1%、令和19年分まで）
  C.JP_RECONSTRUCTION = 0.021;

  // 基礎控除（所得税・令和8年分／国税庁 No.1199、合計所得金額で判定）
  C.jpBasicDeduction = function (totalIncome) {
    if (totalIncome <= 4890000) return 1040000;
    if (totalIncome <= 6550000) return 670000;
    if (totalIncome <= 23500000) return 620000;
    if (totalIncome <= 24000000) return 480000;
    if (totalIncome <= 24500000) return 320000;
    if (totalIncome <= 25000000) return 160000;
    return 0;
  };

  // 基礎控除（個人住民税・最高43万円。令和8年度税制改正でも金額の変更なし）
  C.jpResidentBasic = function (totalIncome) {
    if (totalIncome <= 24000000) return 430000;
    if (totalIncome <= 24500000) return 290000;
    if (totalIncome <= 25000000) return 150000;
    return 0;
  };

  // 給与所得控除（令和8年分・令和9年分／国税庁 No.1410）
  C.jpSalaryDeduction = function (income) {
    if (income <= 2200000) return 740000;
    if (income <= 3600000) return income * 0.30 + 80000;
    if (income <= 6600000) return income * 0.20 + 440000;
    if (income <= 8500000) return income * 0.10 + 1100000;
    return 1950000;
  };

  C.jpSalaryIncome = function (income) {
    return Math.max(0, C.num(income) - C.jpSalaryDeduction(C.num(income)));
  };

  // 令和8年度 協会けんぽ 都道府県単位保険料率（健康保険料率・労使合計、%）
  // 出典: 全国健康保険協会「令和8年度都道府県単位保険料率」
  C.JP_HEALTH = {
    "北海道": 10.28, "青森県": 9.85, "岩手県": 9.51, "宮城県": 10.10, "秋田県": 10.01,
    "山形県": 9.75, "福島県": 9.50, "茨城県": 9.52, "栃木県": 9.82, "群馬県": 9.68,
    "埼玉県": 9.67, "千葉県": 9.73, "東京都": 9.85, "神奈川県": 9.92, "新潟県": 9.21,
    "富山県": 9.59, "石川県": 9.70, "福井県": 9.71, "山梨県": 9.55, "長野県": 9.63,
    "岐阜県": 9.80, "静岡県": 9.61, "愛知県": 9.93, "三重県": 9.77, "滋賀県": 9.88,
    "京都府": 9.89, "大阪府": 10.13, "兵庫県": 10.12, "奈良県": 9.91, "和歌山県": 10.06,
    "鳥取県": 9.86, "島根県": 9.94, "岡山県": 10.05, "広島県": 9.78, "山口県": 10.15,
    "徳島県": 10.24, "香川県": 10.02, "愛媛県": 9.98, "高知県": 10.05, "福岡県": 10.11,
    "佐賀県": 10.55, "長崎県": 10.06, "熊本県": 10.08, "大分県": 10.08, "宮崎県": 9.77,
    "鹿児島県": 10.13, "沖縄県": 9.44
  };

  // 令和8年度の社会保険料率（%）
  C.JP_RATES = {
    kaigo: 1.62,            // 介護保険料率（40〜64歳、全国一律）
    support: 0.23,          // 子ども・子育て支援金率（令和8年4月分から）
    pension: 18.3,          // 厚生年金保険料率（労使合計）
    employment: 0.5,        // 雇用保険料率・労働者負担（一般の事業 5/1,000）
    pensionMin: 88000,      // 厚生年金 標準報酬月額の下限
    pensionMax: 650000,     // 厚生年金 標準報酬月額の上限（32等級）
    bonusHealthCap: 5730000,// 健康保険 標準賞与額の年度累計上限
    bonusPensionCap: 1500000,// 厚生年金 標準賞与額の1回あたり上限
    nenkinMonthly: 17920,   // 国民年金保険料（令和8年度・月額）
    spouseDeduction: 380000,
    dependentDeduction: 380000,
    residentSpouse: 330000,
    residentDependent: 330000,
    residentRate: 0.10,
    perCapita: 6000         // 均等割5,000円＋森林環境税1,000円
  };

  // 標準報酬月額（健康保険50等級・令和8年3月分〜）: [標準報酬月額, 報酬月額の下限]
  C.JP_HYOJUN = [
    [58000, 0], [68000, 63000], [78000, 73000], [88000, 83000], [98000, 93000],
    [104000, 101000], [110000, 107000], [118000, 114000], [126000, 122000], [134000, 130000],
    [142000, 138000], [150000, 146000], [160000, 155000], [170000, 165000], [180000, 175000],
    [190000, 185000], [200000, 195000], [220000, 210000], [240000, 230000], [260000, 250000],
    [280000, 270000], [300000, 290000], [320000, 310000], [340000, 330000], [360000, 350000],
    [380000, 370000], [410000, 395000], [440000, 425000], [470000, 455000], [500000, 485000],
    [530000, 515000], [560000, 545000], [590000, 575000], [620000, 605000], [650000, 635000],
    [680000, 665000], [710000, 695000], [750000, 730000], [790000, 770000], [830000, 810000],
    [880000, 855000], [930000, 905000], [980000, 955000], [1030000, 1005000], [1090000, 1055000],
    [1150000, 1115000], [1210000, 1175000], [1270000, 1235000], [1330000, 1295000], [1390000, 1355000]
  ];

  C.jpStandardMonthly = function (monthly) {
    var m = Math.max(0, C.num(monthly));
    var std = C.JP_HYOJUN[0][0];
    for (var i = 0; i < C.JP_HYOJUN.length; i++) {
      if (m >= C.JP_HYOJUN[i][1]) std = C.JP_HYOJUN[i][0];
    }
    return std;
  };

  /**
   * 日本の給与手取り（令和8年度の社会保険料、令和8年分の所得税、令和8年度の住民税で概算）。
   * opts: { monthly, bonus, pref, over40, spouse, dependents }
   */
  C.jpSalary = function (opts) {
    var o = opts || {};
    var monthly = Math.max(0, C.num(o.monthly));
    var bonus = Math.max(0, C.num(o.bonus));
    var R = C.JP_RATES;
    var pref = C.JP_HEALTH[o.pref] ? o.pref : "東京都";
    var spouse = C.clamp(Math.round(C.num(o.spouse, 0)), 0, 1);
    var deps = C.clamp(Math.round(C.num(o.dependents, 0)), 0, 5);

    var healthRate = C.JP_HEALTH[pref] + R.support + (o.over40 ? R.kaigo : 0);
    var std = C.jpStandardMonthly(monthly);
    var penStd = C.clamp(std, R.pensionMin, R.pensionMax);

    var healthMonthly = Math.round(std * healthRate / 100 / 2);
    var pensionMonthly = Math.round(penStd * R.pension / 100 / 2);
    var employMonthly = Math.floor(monthly * R.employment / 100);

    // 賞与: 標準賞与額は千円未満切捨て
    var bonusStd = Math.floor(bonus / 1000) * 1000;
    var healthBonus = Math.round(Math.min(bonusStd, R.bonusHealthCap) * healthRate / 100 / 2);
    var pensionBonus = Math.round(Math.min(bonusStd, R.bonusPensionCap) * R.pension / 100 / 2);
    var employBonus = Math.floor(bonus * R.employment / 100);

    var insuranceMonthly = healthMonthly + pensionMonthly + employMonthly;
    var insuranceAnnual = insuranceMonthly * 12 + healthBonus + pensionBonus + employBonus;

    var gross = monthly * 12 + bonus;
    var salaryIncome = C.jpSalaryIncome(gross);
    var basic = C.jpBasicDeduction(salaryIncome);
    var deductions = insuranceAnnual + basic + spouse * R.spouseDeduction + deps * R.dependentDeduction;
    var taxable = Math.floor(Math.max(0, salaryIncome - deductions) / 1000) * 1000;
    var baseTax = C.jpTax(taxable);
    var incomeTax = Math.floor(baseTax * (1 + C.JP_RECONSTRUCTION));

    var resBasic = C.jpResidentBasic(salaryIncome);
    var resDeductions = insuranceAnnual + resBasic + spouse * R.residentSpouse + deps * R.residentDependent;
    var resTaxable = Math.floor(Math.max(0, salaryIncome - resDeductions) / 1000) * 1000;
    var resIncomePart = Math.floor(resTaxable * R.residentRate);
    var adjustment = Math.min(2500, resIncomePart);          // 調整控除の概算
    var residentTax = Math.max(0, resIncomePart - adjustment) + (resTaxable > 0 ? R.perCapita : 0);

    var totalTax = incomeTax + residentTax;
    var net = gross - insuranceAnnual - totalTax;

    return {
      pref: pref,
      gross: gross,
      bonus: bonus,
      monthlyGross: monthly,
      standardMonthly: std,
      healthRate: healthRate,
      healthMonthly: healthMonthly,
      pensionMonthly: pensionMonthly,
      employMonthly: employMonthly,
      healthBonus: healthBonus,
      pensionBonus: pensionBonus,
      employBonus: employBonus,
      insuranceMonthly: insuranceMonthly,
      insuranceAnnual: insuranceAnnual,
      salaryIncome: salaryIncome,
      salaryDeduction: C.jpSalaryDeduction(gross),
      basicDeduction: basic,
      otherDeductions: spouse * R.spouseDeduction + deps * R.dependentDeduction,
      taxable: taxable,
      incomeTax: incomeTax,
      reconstructionTax: incomeTax - Math.floor(baseTax),
      residentTax: residentTax,
      residentTaxable: resTaxable,
      totalTax: totalTax,
      net: net,
      monthlyNet: net / 12,
      effectiveRate: gross > 0 ? (gross - net) / gross : 0
    };
  };

  /**
   * フリーランス（個人事業主）の手取り。事業所得から所得税・住民税・国民年金・国民健康保険を差し引く。
   * opts: { revenue, expenses, blue, kokuho, dependents }
   */
  C.jpFreelance = function (opts) {
    var o = opts || {};
    var R = C.JP_RATES;
    var revenue = Math.max(0, C.num(o.revenue));
    var expenses = C.clamp(C.num(o.expenses), 0, Math.max(revenue, 0));
    var blue = o.blue !== false;
    var kokuho = Math.max(0, C.num(o.kokuho));
    var deps = C.clamp(Math.round(C.num(o.dependents, 0)), 0, 5);

    var blueDeduction = blue ? 650000 : 0;
    var businessIncome = Math.max(0, revenue - expenses - blueDeduction);
    var pension = R.nenkinMonthly * 12;
    var socialInsurance = pension + kokuho;

    var basic = C.jpBasicDeduction(businessIncome);
    var deductions = socialInsurance + basic + deps * R.dependentDeduction;
    var taxable = Math.floor(Math.max(0, businessIncome - deductions) / 1000) * 1000;
    var baseTax = C.jpTax(taxable);
    var incomeTax = Math.floor(baseTax * (1 + C.JP_RECONSTRUCTION));

    var resBasic = C.jpResidentBasic(businessIncome);
    var resDeductions = socialInsurance + resBasic + deps * R.residentDependent;
    var resTaxable = Math.floor(Math.max(0, businessIncome - resDeductions) / 1000) * 1000;
    var resIncomePart = Math.floor(resTaxable * R.residentRate);
    var adjustment = Math.min(2500, resIncomePart);
    var residentTax = Math.max(0, resIncomePart - adjustment) + (resTaxable > 0 ? R.perCapita : 0);

    var totalTax = incomeTax + residentTax;
    var net = revenue - expenses - socialInsurance - totalTax;

    return {
      revenue: revenue,
      expenses: expenses,
      blueDeduction: blueDeduction,
      businessIncome: businessIncome,
      pension: pension,
      kokuho: kokuho,
      socialInsurance: socialInsurance,
      basicDeduction: basic,
      deductions: deductions,
      taxable: taxable,
      incomeTax: incomeTax,
      residentTax: residentTax,
      totalTax: totalTax,
      net: net,
      monthlyNet: net / 12,
      takeHomeRate: revenue > 0 ? net / revenue : 0,
      effectiveTaxRate: revenue > 0 ? totalTax / revenue : 0,
      setAside: totalTax + socialInsurance
    };
  };

  /**
   * 日本のローン返済（元利均等／元金均等）。opts: { principal, annualRatePct, years, mode }
   */
  C.jpLoan = function (opts) {
    var o = opts || {};
    return C.krLoan({
      principal: o.principal,
      annualRatePct: o.annualRatePct,
      months: Math.max(1, Math.round(C.num(o.years, 30) * 12)),
      mode: o.mode === "equalPrincipal" ? "equalPrincipal" : "equalPayment"
    });
  };

  return C;
});
