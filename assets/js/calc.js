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
   * opts: { revenue, expensePct, expenses, dependents, pensionAnnual,
   *         standardCredit }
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

    // 3.3% withholding (소득세 3% + 지방소득세 0.3%)
    var withheldIncomeTax = C.floorWon(revenue * 0.03);
    var withheldLocalTax = C.floorWon(revenue * 0.003);
    var withheld = withheldIncomeTax + withheldLocalTax;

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
      withheld: withheld,
      withheldIncomeTax: withheldIncomeTax,
      withheldLocalTax: withheldLocalTax,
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

  return C;
});
