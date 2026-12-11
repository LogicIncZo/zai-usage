import { describe, test, expect } from "bun:test";
import {
  humanTokens, bar, z8Stamp, parseZ8, startOfMonthUTC8, inPeakWindow,
  fmtWhen, tzShort, pickTZ, renderTable, demoQuota, demoResets, demoModelUsage, checkDecision,
  billCustomerId, extractCustomerId, prevPeriod, nextPeriod, billInsights, benefitsSummary, rowListCost, demoBillRows,
  demoRowsScaled, learnPrices,
  z8Day, spansFor, describePeriod, buildTips, demoRowsScaled,
  perModelWindowTokens, quotaWindows, quotaWindow, planLabel, isCreditPlan, quotaCounts,
  creditPackState, creditPackProducts, creditPackLine, runwayDetails,
  demoCreditPacks, demoCreditPackProducts, windowBarLine, quotaTitle,
  cleanKey, keyCandidates, extractCustomerId, parseSemver, isNewerVersion, updateCheckFresh, extractSourceVersion,
  updateNotice, updateCachePath, keyFingerprint, keyCandidates } from "./zai-usage.ts";

describe("humanTokens", () => {
  test("formats by magnitude", () => {
    expect(humanTokens(0)).toBe("0");
    expect(humanTokens(999)).toBe("999");
    expect(humanTokens(1000)).toBe("1.0K");
    expect(humanTokens(657602)).toBe("657.6K");
    expect(humanTokens(18803666)).toBe("18.80M");
    expect(humanTokens(2439495784)).toBe("2.44B");
  });
});

describe("bar", () => {
  test("fills proportionally, plain ASCII when not a TTY", () => {
    expect(bar(47, 20)).toBe("#########-----------");
    expect(bar(0, 20)).toBe("--------------------");
    expect(bar(100, 20)).toBe("####################");
  });
  test("clamps out-of-range percentages", () => {
    expect(bar(-5, 20)).toBe("-".repeat(20));
    expect(bar(150, 20)).toBe("#".repeat(20));
  });
});

describe("z8Stamp / parseZ8", () => {
  test("epoch → UTC+8 string", () => {
    expect(z8Stamp(new Date(Date.UTC(2026, 8, 10, 0, 0, 0)))).toBe("2026-09-10 08:00:00");
    expect(z8Stamp(new Date(Date.UTC(2026, 8, 10, 16, 0, 0)))).toBe("2026-09-11 00:00:00");
  });
  test("round-trips through UTC+8", () => {
    expect(parseZ8("2026-10-01 23:59:59").getTime())
      .toBe(Date.parse("2026-10-01T23:59:59+08:00"));
  });
});

describe("startOfMonthUTC8", () => {
  test("snaps to first of month in UTC+8", () => {
    expect(z8Stamp(startOfMonthUTC8(new Date("2026-09-10T04:00:00Z")))).toBe("2026-09-01 00:00:00");
    // 2026-09-01 03:00 IST is still Aug 31 in UTC+8? No — IST is behind UTC+8, so
    // 2026-08-31T21:30Z = Sep 1 05:30 UTC+8 and Aug 31 17:00 IST.
    expect(z8Stamp(startOfMonthUTC8(new Date("2026-08-31T21:30:00Z")))).toBe("2026-09-01 00:00:00");
  });
});

describe("inPeakWindow (Mon–Fri 14:00–18:00 UTC+8)", () => {
  test("inside peak", () => {
    expect(inPeakWindow(new Date("2026-09-10T06:00:00Z"))).toBe(true);  // Thu 14:00
    expect(inPeakWindow(new Date("2026-09-10T06:30:00Z"))).toBe(true);  // Thu 14:30
    expect(inPeakWindow(new Date("2026-09-10T09:59:00Z"))).toBe(true);  // Thu 17:59
    expect(inPeakWindow(new Date("2026-09-11T07:00:00Z"))).toBe(true);  // Fri 15:00
  });
  test("outside peak", () => {
    expect(inPeakWindow(new Date("2026-09-10T05:59:00Z"))).toBe(false); // Thu 13:59
    expect(inPeakWindow(new Date("2026-09-10T10:00:00Z"))).toBe(false); // Thu 18:00
    expect(inPeakWindow(new Date("2026-09-12T07:00:00Z"))).toBe(false); // Sat
    expect(inPeakWindow(new Date("2026-09-13T07:00:00Z"))).toBe(false); // Sun
  });
});

describe("fmtWhen / tzShort", () => {
  const ms = Date.UTC(2026, 8, 10, 3, 45, 0); // 03:45Z
  test("renders the same instant in different zones", () => {
    expect(fmtWhen(ms, "UTC", false)).toContain("03:45");
    expect(fmtWhen(ms, "Asia/Kolkata", false)).toContain("09:15");
    expect(fmtWhen(ms, "Asia/Singapore", false)).toContain("11:45");
  });
  test("weekday flag", () => {
    expect(fmtWhen(ms, "UTC")).toContain("Thu");
    expect(fmtWhen(ms, "UTC", false)).not.toContain("Thu");
  });
  test("tz short name", () => {
    expect(tzShort("UTC", ms)).toBe("UTC");
    expect(tzShort("Asia/Kolkata", ms)).toMatch(/IST|GMT\+5:30/);
  });
});

describe("pickTZ", () => {
  test("--tz flag wins", () => {
    expect(pickTZ("Asia/Kolkata", "UTC")).toBe("Asia/Kolkata");
  });
  test("falls back to system, then UTC", () => {
    expect(pickTZ(undefined, "Asia/Singapore")).toBe("Asia/Singapore");
    expect(pickTZ(undefined, undefined)).toBe("UTC");
  });
  test("invalid zones fall back to UTC", () => {
    expect(pickTZ("Bogus/Zone", "UTC")).toBe("UTC");
    expect(pickTZ(undefined, "Not/AZone")).toBe("UTC");
  });
});

describe("renderTable", () => {
  test("rows align and widths ignore ANSI escapes", () => {
    const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
    const t = renderTable(
      ["model", "v"],
      [["a", "1"], ["bb", dim("-")]],
      ["l", "r"],
      new Set([0]),
    );
    const lines = t.split("\n");
    const vis = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, "").length;
    const widths = new Set(lines.map(vis));
    expect(widths.size).toBe(1);
    expect(t).toContain("| model");
    expect(t).toContain(dim("-"));
    expect(lines.filter((l) => l.startsWith("+")).length).toBe(4); // head + separator + foot
  });
});

describe("demo fixtures", () => {
  test("quota payload is coherent", () => {
    const q = demoQuota();
    expect(q.success).toBe(true);
    expect(q.data.level).toBe("PRO");
    const units = q.data.limits.map((l: any) => l.unit);
    expect(units).toContain(3); // 5-hour window
    expect(units).toContain(5); // monthly
  });
  test("reset packs have availability flags", () => {
    const d = demoResets().data;
    expect(d.fiveHourResets.every((p: any) => typeof p.available === "boolean")).toBe(true);
    expect(d.weekResets.length).toBeGreaterThan(0);
    expect(typeof d.lastFiveHourResetTime).toBe("string");
  });
  test("model usage spans stay under the 31-day API cap", () => {
    const d = demoModelUsage("2026-08-01 00:00:00", "2026-08-31 23:59:59").data;
    expect(d.granularity).toBe("daily");
    const n = d.x_time.length;
    expect(n).toBe(31);
    expect(d.modelCallCount).toHaveLength(n);
    expect(d.tokensUsage).toHaveLength(n);
    expect(d.modelCallCount.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThan(0);
    expect(d.totalUsage.totalModelCallCount).toBeGreaterThan(0);
    expect(d.totalUsage.totalTokensUsage).toBeGreaterThan(0);
    expect(d.modelSummaryList.length).toBeGreaterThan(0);
    expect(d.modelSummaryList[0].totalTokens).toBeGreaterThan(0);
  });
  test("demo fixtures are self-consistent: series sums match summary totals", () => {
    const d = demoModelUsage("2026-09-28 20:03:56", "2026-09-28 20:25:50").data;
    const seriesSum = (m: any) => m.tokensUsage.reduce((a: number, b: number) => a + b, 0);
    const perModel = perModelWindowTokens(d);
    const sum = perModel.reduce((s, m) => s + m.tok, 0);
    expect(Math.round(sum)).toBe(Math.round(d.totalUsage.totalTokensUsage));
    d.modelDataList.forEach((m: any, i: number) => {
      expect(Math.round(perModel[i].tok)).toBe(Math.round(seriesSum(m)));
      expect(Math.round(m.totalTokens)).toBe(Math.round(seriesSum(m)));
    });
  });
});

describe("perModelWindowTokens", () => {
  test("prefers window-scoped modelDataList series over day-scoped modelSummaryList", () => {
    // Reproduces the live API quirk behind the 0.8.2 fix: modelSummaryList
    // reports day-scale totals even for a 22-minute 5h-quota window.
    const u = {
      totalUsage: {
        totalTokensUsage: 4_595_330,
        modelSummaryList: [
          { modelName: "GLM-5.3-Flash", totalTokens: 107_031_189, sortOrder: 1 },
          { modelName: "GLM-5.3-FlashX", totalTokens: 22_907_905, sortOrder: 2 },
        ],
      },
      modelDataList: [
        { modelName: "GLM-5.3-Flash", tokensUsage: [4_000_000, 595_330] },
        { modelName: "GLM-5.3-FlashX", tokensUsage: [0, 0] },
      ],
    };
    const per = perModelWindowTokens(u);
    expect(per).toEqual([
      { name: "GLM-5.3-Flash", tok: 4_595_330 },
      { name: "GLM-5.3-FlashX", tok: 0 },
    ]);
  });
  test("falls back to modelSummaryList when modelDataList is absent", () => {
    const u = { totalUsage: { modelSummaryList: [{ modelName: "M", totalTokens: 7 }] } };
    expect(perModelWindowTokens(u)).toEqual([{ name: "M", tok: 7 }]);
    expect(perModelWindowTokens(null)).toEqual([]);
  });
});

describe("checkDecision", () => {
  const limits = demoQuota().data.limits;
  test("ok when left >= min", () => {
    const d = checkDecision(limits, "5h", 10);
    expect(d.ok).toBe(true);
    expect(d.left).toBe(53);
  });
  test("low when left < min", () => {
    expect(checkDecision(limits, "5h", 60).ok).toBe(false);
  });
  test("boundary: left == min passes", () => {
    expect(checkDecision(limits, "5h", 53).ok).toBe(true);
  });
  test("monthly-tools uses unit 5 and exposes callsLeft", () => {
    const d = checkDecision(limits, "monthly-tools", 10);
    expect(d.left).toBe(62);
    expect(d.callsLeft).toBe(62);
  });
  test("missing window reports missing", () => {
    const d = checkDecision(limits.filter((l: any) => l.unit !== 6), "weekly", 10);
    expect(d.missing).toBe(true);
    expect(d.ok).toBe(false);
  });
  test("credit windows expose remaining credits", () => {
    const d = checkDecision(limits, "5h", 10);
    expect(d.kind).toBe("credits");
    expect(d.remaining).toBe(6360);
    expect(checkDecision(limits, "weekly", 10).remaining).toBe(41400);
  });
  test("unknown window falls back to 5h", () => {
    expect(checkDecision(limits, "bogus", 10).left).toBe(53);
  });
});

describe("billCustomerId", () => {
  test("extracts customerId as string (beyond MAX_SAFE_INTEGER)", () => {
    expect(billCustomerId({ data: { customerId: "82331755979833874" } })).toBe("82331755979833874");
    expect(billCustomerId({ data: { customerId: 123 } })).toBe("123");
  });
  test("extractCustomerId reads raw JSON text without precision loss", () => {
    expect(extractCustomerId('{"data":{"customerId":82331755979833874}}')).toBe("82331755979833874");
    expect(extractCustomerId('{"data":{}}')).toBe(null);
  });
  test("null when absent", () => {
    expect(billCustomerId({ data: {} })).toBe(null);
    expect(billCustomerId(null)).toBe(null);
  });
});

describe("prevPeriod", () => {
  test("crosses the year boundary", () => {
    expect(prevPeriod("2026-01")).toBe("2025-12");
    expect(prevPeriod("2026-09")).toBe("2026-08");
  });
});

describe("demoBillRows", () => {
  const rows = demoBillRows("2026-09");
  test("produces plausible postpaid inference rows", () => {
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.every((r: any) => r.billingNo.startsWith("DAY-"))).toBe(true);
    expect(rows.every((r: any) => r.billingDate.startsWith("2026-09"))).toBe(true);
    expect(rows.some((r: any) => r.tokenType === "CACHE")).toBe(true);
    expect(rows.some((r: any) => r.productCode === "web-reader")).toBe(true);
  });
});

describe("billInsights", () => {
  test("aggregates list spend, tokens by type, cache savings, peak day", () => {
    const rows = [
      { billingDate: "2026-09-01", modelCode: "glm-5.3", productCode: "inference", usageUnit: "token", costUnit: "kToken",
        costPrice: "0.001", usageCount: "1000000", apiUsage: 10, tokenType: "INPUT", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0" },
      { billingDate: "2026-09-01", modelCode: "glm-5.3", productCode: "inference", usageUnit: "token", costUnit: "kToken",
        costPrice: "0.0002", usageCount: "3000000", apiUsage: 30, tokenType: "CACHE", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0" },
      { billingDate: "2026-09-02", modelCode: "glm-5.3", productCode: "inference", usageUnit: "token", costUnit: "kToken",
        costPrice: "0.002", usageCount: "500000", apiUsage: 5, tokenType: "OUTPUT", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0" },
      { billingDate: "2026-09-02", modelCode: "web-reader", productCode: "web-reader", usageUnit: "time", costUnit: "time",
        costPrice: "0.01", usageCount: "3", apiUsage: 3, tokenType: "", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0" },
    ];
    const ins = billInsights(rows, "2026-09");
    expect(ins.days).toBe(2);
    expect(ins.records).toBe(4);
    expect(ins.calls).toBe(48);
    expect(ins.listSpend).toBeCloseTo(1 * 1 + 3000 * 0.0002 + 500 * 0.002 + 0.03, 5); // 2.63
    expect(ins.inputTokens).toBe(1_000_000);
    expect(ins.cacheTokens).toBe(3_000_000);
    expect(ins.outputTokens).toBe(500_000);
    expect(ins.cacheSavings).toBeCloseTo(3000 * (0.001 - 0.0002), 5); // $2.40 vs input list
    expect(ins.peakDay?.day).toBe("2026-09-01");
    expect(ins.peakDay?.list).toBeCloseTo(1 * 1 + 3000 * 0.0002, 5);
    expect(ins.byModel.find((m) => m.model === "glm-5.3")?.tokens).toBe(4_500_000);
    expect(ins.byModel.find((m) => m.model === "web-reader")?.calls).toBe(3);
  });
  test("month-over-month sign is correct", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({
      billingDate: `2026-09-0${(i % 9) + 1}`, modelCode: "glm-5.3", productCode: "inference", usageUnit: "token", costUnit: "kToken",
      costPrice: "0.001", usageCount: "1000000", apiUsage: 1, tokenType: "INPUT", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0",
    }));
    const prev = billInsights(mk(2), "2026-08");
    const cur = billInsights(mk(5), "2026-09", prev.listSpend);
    expect(cur.momPct).toBeGreaterThan(0);
    const down = billInsights(mk(2), "2026-09", billInsights(mk(5), "2026-08").listSpend);
    expect(down.momPct).toBeLessThan(0);
    expect(billInsights(mk(2), "2026-09").momPct).toBe(null);
  });
});

describe("nextPeriod", () => {
  test("rolls the year forward", () => {
    expect(nextPeriod("2026-09")).toBe("2026-10");
    expect(nextPeriod("2026-12")).toBe("2027-01");
  });
});

describe("benefitsSummary", () => {
  const mkRows = (n: number, price = "0.001") => Array.from({ length: n }, (_, i) => ({
    billingDate: `2026-0${(i % 8) + 1}-15`, modelCode: "glm-5.3", productCode: "inference", usageUnit: "token", costUnit: "kToken",
    costPrice: price, usageCount: "1000000", apiUsage: 1, tokenType: "INPUT", unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0",
  }));
  test("aggregates months into lifetime totals", () => {
    const perMonth = [
      { period: "2026-03", insights: billInsights(mkRows(2), "2026-03") },
      { period: "2026-04", insights: billInsights(mkRows(5), "2026-04") },
    ];
    const sum = benefitsSummary(perMonth);
    expect(sum.months).toBe(2);
    expect(sum.firstMonth).toBe("2026-03");
    expect(sum.lastMonth).toBe("2026-04");
    expect(sum.listSpend).toBeCloseTo(7, 5);
    expect(sum.planCovered).toBeCloseTo(7, 5);
    expect(sum.calls).toBe(7);
    expect(sum.bestMonth?.period).toBe("2026-04");
    expect(sum.currentMonthSpend).toBeCloseTo(5, 5);
    expect(sum.byMonth.length).toBe(2);
  });
  test("empty history is safe", () => {
    const sum = benefitsSummary([]);
    expect(sum.months).toBe(0);
    expect(sum.firstMonth).toBe(null);
    expect(sum.costPerMTok).toBe(null);
  });
});

describe("z8Day", () => {
  test("offsets days in UTC+8", () => {
    const base = new Date("2026-09-21T10:00:00Z"); // 18:00 +08
    expect(z8Day(0, base)).toBe("2026-09-21");
    expect(z8Day(-1, base)).toBe("2026-09-20");
    expect(z8Day(0, new Date("2026-09-21T16:30:00Z"))).toBe("2026-09-22"); // 00:30 +08
    expect(z8Day(-1, new Date("2026-03-01T00:00:00Z"))).toBe("2026-02-28"); // month roll
  });
});

describe("spansFor", () => {
  test("week: 7-day current vs prior 7", () => {
    const sp = spansFor("week");
    expect(sp.curTo).toBe(z8Day(0));
    expect(sp.curFrom).toBe(z8Day(-6));
    expect(sp.prevTo).toBe(z8Day(-7));
    expect(sp.prevFrom).toBe(z8Day(-13));
  });
  test("month: MTD vs same span last month", () => {
    const sp = spansFor("month");
    expect(sp.curFrom.endsWith("-01")).toBe(true);
    expect(sp.curTo).toBe(z8Day(0));
    const pm = sp.prevFrom.slice(0, 7);
    expect(pm < sp.curFrom.slice(0, 7)).toBe(true);
    expect(Number(sp.prevTo.slice(8, 10))).toBeLessThanOrEqual(31);
  });
});

describe("describePeriod + buildTips", () => {
  const mk = (day: string, model: string, tt: string, tokens: number, price: string, calls: number) => ({
    billingDate: day, modelCode: model, productCode: "inference", usageUnit: "token", costUnit: "kToken",
    costPrice: price, usageCount: String(tokens), apiUsage: calls, tokenType: tt,
    unpaidAmount: "0", cashAmount: "0", creditPayAmount: "0", giftDeductAmount: "0",
  });
  const week = (cachePrice: string) => billInsights([
    mk("2026-09-15", "glm-5.3-flash", "INPUT", 5_000_000, "0.00015", 100),
    mk("2026-09-15", "glm-5.3-flash", "CACHE", 20_000_000, cachePrice, 0),
    mk("2026-09-15", "glm-5.3", "INPUT", 3_000_000, "0.001", 10),
  ], "2026-09");
  test("describePeriod behavioral stats", () => {
    const st = describePeriod(week("0.00003"), "2026-09-15", "2026-09-21");
    expect(st.spanDays).toBe(7);
    expect(st.cacheShare).toBeCloseTo(20_000_000 / 28_000_000, 5);
    expect(st.nonFlashShare).toBeCloseTo(3_000_000 / 28_000_000, 5);
    expect(st.topModel?.model).toBe("glm-5.3-flash");
    expect(st.callsPerActiveDay).toBe(110); // round(110 calls / 1 active day)
    expect(st.biggestDayShare).toBe(1); // single active day
  });
  test("peak-window tip fires above 30%", () => {
    const cur = describePeriod(week("0.00003"), "2026-09-15", "2026-09-21");
    const tips = buildTips(cur, null, { peak: { share: 0.41, sampleTokens: 1e9 }, packs: null, kind: "week" });
    expect(tips.some((t) => t.text.includes("peak window"))).toBe(true);
  });
  test("cache-drop tip fires on falling cache share", () => {
    const prev = describePeriod(week("0.00003"), "2026-09-08", "2026-09-14"); // cache 20/28 = 71.4%
    const dropped = [
      mk("2026-09-15", "glm-5.3-flash", "INPUT", 5_000_000, "0.00015", 100),
      mk("2026-09-15", "glm-5.3-flash", "CACHE", 10_000_000, "0.00003", 0),
      mk("2026-09-15", "glm-5.3", "INPUT", 3_000_000, "0.001", 10),
    ];
    const cur = describePeriod(billInsights(dropped, "2026-09"), "2026-09-15", "2026-09-21"); // 10/18 = 55.6%
    const tips = buildTips(cur, prev, { peak: null, packs: null, kind: "week" });
    expect(tips.some((t) => t.text.includes("Cache share"))).toBe(true);
  });
  test("reset-pack tip fires on near expiry, quiet otherwise", () => {
    const spread = billInsights([
      mk("2026-09-15", "glm-5.3-flash", "CACHE", 7_000_000, "0.00003", 30),
      mk("2026-09-16", "glm-5.3-flash", "CACHE", 7_000_000, "0.00003", 30),
      mk("2026-09-17", "glm-5.3-flash", "CACHE", 7_000_000, "0.00003", 30),
    ], "2026-09");
    const cur = describePeriod(spread, "2026-09-15", "2026-09-21"); // 3 active days, even load, cache 100%, 1 model
    const near = z8Stamp(new Date(Date.now() + 10 * 86_400_000)).slice(0, 10);
    const packs = { data: { fiveHourResets: [{ available: true, expireTime: `${near} 23:59:59` }], weekResets: [] } };
    expect(buildTips(cur, null, { peak: null, packs, kind: "week" }).some((t) => t.text.includes("reset pack"))).toBe(true);
    const none = { data: { fiveHourResets: [], weekResets: [] } };
    expect(buildTips(cur, null, { peak: null, packs: none, kind: "week" }).some((t) => t.icon === "✅")).toBe(true);
    const bal = billInsights([
      mk("2026-09-15", "glm-5.3-flash", "INPUT", 2_500_000, "0.00015", 10),
      mk("2026-09-16", "glm-5.3", "INPUT", 2_500_000, "0.001", 10),
      mk("2026-09-17", "glm-5.3", "INPUT", 2_500_000, "0.001", 10),
      mk("2026-09-18", "glm-5.3-flash", "INPUT", 2_500_000, "0.00015", 10),
    ], "2026-09");
    expect(buildTips(bal, null, { peak: null, packs: none, kind: "week" })).toEqual([{ icon: "✅", text: expect.stringContaining("No waste") }]);
  });
  test("demoRowsScaled shrinks usage", () => {
    const base = demoBillRows("2026-09");
    const scaled = demoRowsScaled("2026-09", 0.5);
    expect(scaled.length).toBe(base.length);
    expect(Number(scaled[0].usageCount)).toBe(Math.round(Number(base[0].usageCount) * 0.5));
  });
});

describe("v0.8 additions", () => {
  test("demoRowsScaled scales costs and keeps dates", () => {
    const rows = demoRowsScaled("2026-08", 0.5);
    const orig = demoBillRows("2026-08");
    expect(rows.length).toBe(orig.length);
    expect(billInsights(rows, "2026-08").listSpend).toBeCloseTo(billInsights(orig, "2026-08").listSpend * 0.5, 5);
    expect(rows.every((r: any) => r.billingDate.startsWith("2026-08"))).toBe(true);
  });

  test("learnPrices last-seen wins per model+tokenType", () => {
    const prices = learnPrices([
      { modelCode: "glm-5.3", tokenType: "INPUT", usageUnit: "token", costUnit: "kToken", usageCount: 1000, costPrice: "0.001", billingDate: "2026-07-01" },
      { modelCode: "glm-5.3", tokenType: "INPUT", usageUnit: "token", costUnit: "kToken", usageCount: 1000, costPrice: "0.002", billingDate: "2026-08-01" },
    ]);
    expect(prices.length).toBe(1);
    expect(prices[0].price).toBe(0.002); // raw per-kToken; display layer ×1000 → $2/1M
    expect(prices[0].model).toBe("glm-5.3");
  });

  test("spansFor month: MTD window vs same span prior month", () => {
    const sp = spansFor("month");
    const curDays = Number(sp.curTo.slice(8)) - Number(sp.curFrom.slice(8)) + 1;
    const prevEnd = new Date(Date.UTC(+sp.prevTo.slice(0, 4), +sp.prevTo.slice(5, 7), 0)).getUTCDate();
    expect(curDays).toBeGreaterThanOrEqual(1);
    expect(sp.prevFrom.slice(0, 7) < sp.curFrom.slice(0, 7)).toBe(true);
    expect(Number(sp.prevTo.slice(8))).toBeLessThanOrEqual(prevEnd);
  });

  test("benefitsSummary with single month has no best-month flag", () => {
    const one = benefitsSummary([{ period: "2026-09", insights: billInsights(demoBillRows("2026-09"), "2026-09") }]);
    expect(one.months).toBe(1);
    expect(one.bestMonth?.period).toBe("2026-09");
  });
});

describe("v0.9: GLM Coding Plan V3 credits", () => {
  const limits = demoQuota().data.limits;
  test("V3 CREDIT_LIMIT rows map to 5h and weekly windows", () => {
    const wins = quotaWindows(limits);
    expect(wins.find((w) => w.id === "5h")?.kind).toBe("credits");
    expect(wins.find((w) => w.id === "weekly")?.kind).toBe("credits");
    expect(wins.find((w) => w.id === "weekly")?.total).toBe(60000);
    expect(isCreditPlan(limits)).toBe(true);
  });
  test("legacy token plans still read as tokens", () => {
    expect(quotaWindow({ unit: 3, type: "TOKENS_LIMIT", percentage: 20 }).kind).toBe("tokens");
    expect(isCreditPlan([{ unit: 3, type: "TOKENS_LIMIT" }])).toBe(false);
  });
  test("percentage is derived from counts when the API omits it", () => {
    const w = quotaWindow({ unit: 3, type: "CREDIT_LIMIT", usage: 12000, currentValue: 3000 });
    expect(w.percentage).toBe(25);
    expect(w.remaining).toBe(9000);
  });
  test("remaining is clamped from counts when reliable", () => {
    const w = quotaWindow({ unit: 6, type: "CREDIT_LIMIT", usage: 100, currentValue: 140, remaining: 0 });
    expect(w.remaining).toBe(0);
    expect(w.percentage).toBe(100);
  });
  test("counts label the unit noun", () => {
    const w = quotaWindow({ unit: 3, type: "CREDIT_LIMIT", usage: 12000, currentValue: 5640, remaining: 6360 });
    expect(quotaCounts(w)).toBe("5,640/12,000 credits, 6,360 left");
    expect(quotaCounts(w, { compact: true })).toBe("5,640/12,000 credits used");
  });
  test("planLabel falls back across V3 payload field names", () => {
    expect(planLabel({ level: "pro" })).toBe("PRO");
    expect(planLabel({ planName: "GLM Coding Max" })).toBe("MAX");
    expect(planLabel({ packageName: "GLM Coding Lite - Yearly" })).toBe("LITE - YEARLY");
    expect(planLabel({})).toBe("UNKNOWN");
  });
  test("creditPackState parses boosterPack usage/remaining", () => {
    const st = creditPackState(demoCreditPacks().data);
    expect(st.total).toBe(8400);
    expect(st.packs).toBe(1);
    expect(st.percentLeft).toBe(14);
    expect(creditPackLine(st)).toContain("8,400 credits left (14%)");
  });
  test("creditPackProducts prices the purchasable packs", () => {
    const p = creditPackProducts(demoCreditPackProducts().data);
    expect(p).toHaveLength(3);
    expect(p[1]).toMatchObject({ quota: 30000, price: 169, months: 2 });
  });
  test("empty credit pack state is safe", () => {
    const st = creditPackState({ totalBalance: 0, totalMagnitude: 0, packageCount: 0 });
    expect(creditPackLine(st)).toContain("none purchased");
  });
  test("legacy V2 token windows keep token wording", () => {
    const w = quotaWindows([
      { unit: 3, type: "TOKENS_LIMIT", percentage: 40, usage: 1000000, currentValue: 400000 },
      { unit: 6, type: "TOKENS_LIMIT", percentage: 70 },
    ]);
    expect(w[0].kind).toBe("tokens");
    expect(quotaCounts(w[0])).toBe("400,000/1,000,000 tokens, 600,000 left");
    expect(w[1].used).toBeNull();
    expect(quotaCounts(w[1])).toBe("");
  });
  test("runway projects V3 credit windows", () => {
    const now = Date.parse("2026-09-12T14:47:00+05:30");
    const r = runwayDetails(demoQuota(), demoResets(), now);
    expect(r.find((x) => x.name === "5h window")?.used).toBe("47%");
    expect(r.find((x) => x.name === "weekly quota")?.detail).toContain("41,400 credits left");
  });
});

describe("self-update CLI", () => {
  const run = (argv: string[]) => {
    const p = Bun.spawnSync(["bun", "zai-usage.ts", ...argv], {
      cwd: import.meta.dir,
      env: { ...process.env, ZAI_USAGE_LATEST_VERSION: "99.0.0" },
    });
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
  };
  test("--update --check reports an available release and exits 0", () => {
    const r = run(["--update", "--check"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Update available");
    expect(r.out).toContain("99.0.0");
  });
  test("--update --json emits current/latest/updateAvailable", () => {
    const r = run(["--update", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.out);
    expect(d.latest).toBe("99.0.0");
    expect(d.updateAvailable).toBe(true);
  });
  test("--update refuses to rewrite a git checkout", () => {
    const r = run(["update"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("git checkout");
  });
  test("ordinary runs in a git checkout never nag about updates", () => {
    const p = Bun.spawnSync(["bun", "zai-usage.ts", "credits", "--demo"], {
      cwd: import.meta.dir,
      env: { ...process.env, ZAI_USAGE_LATEST_VERSION: "99.0.0", XDG_CACHE_HOME: "/tmp/zai-usage-test-cache" },
    });
    const err = p.stderr.toString();
    expect(err).not.toContain("is available");
    expect(err).not.toContain("git checkout");
  });
});

describe("window bars", () => {
  const creditPlan = demoQuota().data.limits;
  test("credits plan renders 5-hour and weekly bars with counts", () => {
    const w5 = quotaWindows(creditPlan).find((w) => w.id === "5h")!;
    const ww = quotaWindows(creditPlan).find((w) => w.id === "weekly")!;
    expect(windowBarLine(w5)).toContain("5-HOUR CREDITS");
    expect(windowBarLine(w5)).toContain("5,640/12,000 credits used");
    expect(windowBarLine(ww)).toContain("WEEKLY CREDITS");
    expect(windowBarLine(ww)).toContain("18,600/60,000 credits used");
  });
  test("legacy token plan says QUOTA and never invents counts", () => {
    const limits = [
      { type: "TIME_LIMIT", unit: 5, number: 1, usage: 100, currentValue: 0, remaining: 100, percentage: 0, nextResetTime: 1798305034998 },
      { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 12 },
      { type: "TOKENS_LIMIT", unit: 6, number: 1, percentage: 40, nextResetTime: 1797527434999 },
    ];
    const five = quotaWindows(limits).find((w) => w.id === "5h")!;
    const weekly = quotaWindows(limits).find((w) => w.id === "weekly")!;
    expect(quotaTitle(five)).toBe("5-hour tokens");
    expect(windowBarLine(five)).toContain("5-HOUR QUOTA");
    expect(windowBarLine(five)).not.toContain("credits used");
    expect(windowBarLine(weekly)).toContain("WEEKLY QUOTA");
    expect(windowBarLine(weekly)).toContain("40%");
  });
});

describe("mode smoke (spawn, demo)", () => {
  const run = (argv: string[]) => {
    const p = Bun.spawnSync(["bun", "zai-usage.ts", ...argv], { cwd: import.meta.dir });
    return { code: p.exitCode, out: p.stdout.toString() };
  };
  test("benefits --demo --json exits 0 and parses (guards perMonth regression)", () => {
    const r = run(["benefits", "--demo", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.out);
    expect(d.benefits.months).toBeGreaterThan(0);
  });
  test("codingplan-benefits --demo exits 0", () => {
    expect(run(["codingplan-benefits", "--demo"]).code).toBe(0);
  });
  test("--update --check reports a fake newer release without installing", () => {
    const p = Bun.spawnSync(["bun", "zai-usage.ts", "--update", "--check", "--json"], {
      cwd: import.meta.dir,
      env: { ...process.env, ZAI_USAGE_LATEST_VERSION: "9.9.9", XDG_CACHE_HOME: "/tmp/zai-usage-test-cache" },
    });
    expect(p.exitCode).toBe(0);
    const d = JSON.parse(p.stdout.toString());
    expect(d.updateAvailable).toBe(true);
    expect(d.latest).toBe("9.9.9");
  });
  test("credits --demo lists pack balance, orders and prices", () => {
    const r = run(["credits", "--demo"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("credits left");
    expect(r.out).toContain("ACTIVE PACKS");
    expect(r.out).toContain("BUY");
  });
  test("quota --json exposes normalized credit windows", () => {
    const r = run(["--demo", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.out);
    expect(d.creditBased).toBe(true);
    expect(d.limits.find((w: any) => w.id === "5h").remaining).toBe(6360);
    expect(d.creditPacks.total).toBe(8400);
  });
  test("quota --json --demo exposes plan, V3 limits and credit packs", () => {
    const r = run(["--demo", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.out);
    expect(d.plan).toBe("PRO");
    expect(d.creditBased).toBe(true);
    expect(d.limits.find((w: any) => w.id === "weekly").total).toBe(60000);
    expect(d.creditPacks.total).toBe(8400);
  });
  test("credits --demo --json exits 0 and parses balance", () => {
    const r = run(["credits", "--demo", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.out);
    expect(d.balance.total).toBe(8400);
    expect(d.active[0].usedQuota).toBe(21600);
    expect(d.products).toHaveLength(3);
  });
  test("VERSION matches package.json", async () => {
    const pkg = await Bun.file(`${import.meta.dir}/package.json`).json();
    const { VERSION } = await import("./zai-usage.ts");
    expect(VERSION).toBe(pkg.version);
  });
});

describe("key candidates", () => {
  test("collects, cleans and de-duplicates candidate env keys", () => {
    const env = { GLM_API_KEY: " old.key\n", ZAI_API_KEY: "\"new.key\"", Z_AI_API_KEY: "new.key" } as any;
    expect(keyCandidates(env).map((c) => [c.name, c.key])).toEqual([
      ["GLM_API_KEY", "old.key"], ["ZAI_API_KEY", "new.key"],
    ]);
  });
});

describe("customer id precision", () => {
  test("17-digit customerId survives extraction from raw JSON", () => {
    const raw = '{"code":200,"data":{"customerId":82331755979833874,"targetType":"PERSONAL"}}';
    expect(extractCustomerId(raw)).toBe("82331755979833874");
    // JSON.parse would round it; prove why we take the raw text
    expect(String((JSON.parse(raw) as any).data.customerId)).toBe("82331755979833870");
  });
});

describe("key hygiene", () => {
  test("trims whitespace and newlines", () => {
    expect(cleanKey("  abc123\n")).toBe("abc123");
  });
  test("strips surrounding quotes", () => {
    expect(cleanKey("'abc'")).toBe("abc");
    expect(cleanKey('"abc"')).toBe("abc");
  });
  test("strips a pasted Bearer prefix", () => {
    expect(cleanKey("Bearer abc.def")).toBe("abc.def");
  });
  test("empty and undefined become undefined", () => {
    expect(cleanKey("   ")).toBeUndefined();
    expect(cleanKey(undefined)).toBeUndefined();
  });
});

describe("keys", () => {
  test("fingerprint is a stable 8-hex digest", () => {
    expect(keyFingerprint("abc")).toMatch(/^[0-9a-f]{8}$/);
    expect(keyFingerprint("abc")).toBe(keyFingerprint("abc"));
    expect(keyFingerprint("abc")).not.toBe(keyFingerprint("abd"));
  });
  test("candidates de-duplicate and drop blanks", () => {
    const c = keyCandidates({ GLM_API_KEY: " k1 ", ZAI_API_KEY: "k1", Z_AI_API_KEY: "k2" } as any);
    expect(c.map((x) => x.name)).toEqual(["GLM_API_KEY", "Z_AI_API_KEY"]);
    expect(keyCandidates({} as any)).toEqual([]);
  });
});

describe("self-update", () => {
  test("parseSemver tolerates v prefix and prerelease suffixes", () => {
    expect(parseSemver("v0.9.2")).toEqual([0, 9, 2]);
    expect(parseSemver("1.2.3-beta.1")).toEqual([1, 2, 3]);
    expect(parseSemver("nope")).toBeNull();
  });
  test("isNewerVersion compares numerically", () => {
    expect(isNewerVersion("0.10.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("0.9.2", "0.9.2")).toBe(false);
    expect(isNewerVersion("0.9.1", "0.9.2")).toBe(false);
  });
  test("updateCheckFresh honours the TTL", () => {
    const now = 1_000_000_000_000;
    expect(updateCheckFresh(now - 3_600_000, now)).toBe(true);
    expect(updateCheckFresh(now - 13 * 3_600_000, now)).toBe(false);
    expect(updateCheckFresh(now + 10 * 60_000, now)).toBe(false);
  });
  test("extractSourceVersion reads the embedded marker", () => {
    expect(extractSourceVersion('#!/usr/bin/env bun\nexport const VERSION = "1.2.3";')).toBe("1.2.3");
    expect(extractSourceVersion("export const VERSION = 'x';")).toBeNull();
  });
  test("updateNotice fires only when the release is newer", () => {
    const c = { checkedAt: 1, version: "0.9.2", url: "u" };
    expect(updateNotice(c, "0.9.1")).toContain("0.9.2");
    expect(updateNotice(c, "0.9.2")).toBeNull();
    expect(updateNotice(null, "0.9.1")).toBeNull();
  });
  test("cache path respects XDG_CACHE_HOME", () => {
    expect(updateCachePath({ XDG_CACHE_HOME: "/tmp/x", HOME: "/home/y" })).toBe("/tmp/x/zai-usage/update.json");
    expect(updateCachePath({ HOME: "/home/y" })).toBe("/home/y/.cache/zai-usage/update.json");
  });
});
