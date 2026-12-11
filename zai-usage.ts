#!/usr/bin/env bun
import { writeFileSync, readFileSync, mkdirSync, renameSync, chmodSync, realpathSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
// Keys pasted from chat/consoles often carry quotes, a trailing newline, or a
// "Bearer " prefix; all three make the API answer "身份验证失败" (code 1000).
export function cleanKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let k = String(raw).replace(/[\u200b\ufeff]/g, "").trim().replace(/^["']|["']$/g, "").trim();
  k = k.replace(/^Bearer\s+/i, "").trim();
  k = k.replace(/\s+/g, "");
  return k || undefined;
}
const KEY_SOURCE = ["GLM_API_KEY", "ZAI_API_KEY", "Z_AI_API_KEY"].find((n) => cleanKey(process.env[n]));
const KEY = cleanKey(KEY_SOURCE ? process.env[KEY_SOURCE] : undefined);

const BASE = "https://api.z.ai/api/monitor/usage";
const BOOSTER = "https://api.z.ai/api/biz/boosterPack";
export const VERSION = "0.9.4";
const args = process.argv.slice(2);
const jsonOut = args.includes("--json");
const DEMO = args.includes("--demo");
const REPO = "LogicIncZo/zai-usage";
const UPDATE_TTL_MS = 12 * 3_600_000;
const UPDATE_TIMEOUT_MS = 2_000;
const NO_UPDATE_CHECK = process.env.ZAI_USAGE_NO_UPDATE === "1" || args.includes("--no-update");
const EXPLICIT_OPTS = args.includes("--help") || args.includes("-h") || args.includes("--version") || args.includes("-v");
// --team / --target TEAM: team plans report resets under targetType=TEAM
// (Credits Packs themselves are personal-plan only).
const TARGET_TYPE = (() => {
  const i = args.indexOf("--target");
  if (i > -1 && args[i + 1]) return String(args[i + 1]).toUpperCase();
  return args.includes("--team") ? "TEAM" : "PERSONAL";
})();
const RESETS_URL = `https://api.z.ai/api/biz/customer-package-reset/list?targetType=${TARGET_TYPE}`;
// Key selection: --key-env NAME reads the key from any env var (multi-key/profiles).
export let ACTIVE_SOURCE: string | undefined = (() => {
  const i = args.indexOf("--key-env");
  return i > -1 && args[i + 1] ? args[i + 1] : KEY_SOURCE;
})();
export let ACTIVE_KEY: string | undefined = (() => {
  const i = args.indexOf("--key-env");
  if (i > -1 && args[i + 1]) return cleanKey(process.env[args[i + 1]]);
  return KEY;
})();

const KEY_ENV_EXPLICIT = args.includes("--key-env");
// Every other candidate key in the environment, cleaned and de-duplicated.
// A stale GLM_API_KEY next to a valid ZAI_API_KEY is a common setup, so the
// client rotates on an auth failure instead of failing the whole run.
export function keyCandidates(env: NodeJS.ProcessEnv = process.env): Array<{ name: string; key: string }> {
  const out: Array<{ name: string; key: string }> = [];
  for (const n of ["GLM_API_KEY", "ZAI_API_KEY", "Z_AI_API_KEY"]) {
    const key = cleanKey(env[n]);
    if (key && !out.some((c) => c.key === key)) out.push({ name: n, key });
  }
  return out;
}
const TRIED = new Set<string>();

// Short, non-reversible id for a key so a user can tell two keys apart in a
// terminal or a support thread without ever printing the secret.
export function keyFingerprint(key: string | undefined): string {
  if (!key) return "—";
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// Display timezone: --tz <IANA zone> wins, else system local, else UTC.
// (The Z.ai API itself always speaks UTC+8 — that is protocol, not presentation.)
export function pickTZ(flag: string | undefined, system: string | undefined): string {
  const cand = flag || system || "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone: cand }); return cand; }
  catch { return "UTC"; }
}
export function safeSystemTZ(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}
export let TZ = pickTZ(args.includes("--tz") ? args[args.indexOf("--tz") + 1] : undefined, safeSystemTZ());
export function tzShort(tz: string, ms: number = Date.now()): string {
  try {
    return new Intl.DateTimeFormat(["en-IN", "en"], { timeZone: tz, timeZoneName: "short" })
      .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value || tz;
  } catch { return tz; }
}

// --demo: bundled synthetic payloads, frozen clock (Fri 12 Sept 2026, 14:47 IST = peak window).
// No API key needed; all data is fake.
const DEMO_NOW = new Date("2026-09-12T14:47:00+05:30").getTime();
if (DEMO) {
  const RealDate = Date;
  // @ts-ignore — freeze both Date.now() and new Date() at DEMO_NOW
  globalThis.Date = class extends RealDate {
    constructor(...a: any[]) { a.length === 0 ? super(DEMO_NOW) : super(...(a as [])); }
    static now() { return DEMO_NOW; }
  } as any;
}

const r3 = (n: number) => Number(n.toPrecision(3));

// GLM Coding Plan V3 payload: limits are CREDIT_LIMIT rows. `usage` is the
// window's credit cap, `currentValue` the credits spent, `remaining` the rest.
export function demoQuota(): any {
  return {
    code: 200, msg: "Operation successful", success: true,
    data: {
      level: "PRO", planName: "GLM Coding Pro",
      limits: [
        { unit: 3, number: 5, type: "CREDIT_LIMIT", percentage: 47, usage: 12000, currentValue: 5640, remaining: 6360,
          nextResetTime: DEMO_NOW + 133 * 60_000 },
        { unit: 6, number: 1, type: "CREDIT_LIMIT", percentage: 31, usage: 60000, currentValue: 18600, remaining: 41400,
          nextResetTime: DEMO_NOW + 4 * 86_400_000 + 11 * 3_600_000 },
        { unit: 5, type: "TIME_LIMIT", percentage: 38, currentValue: 38, usage: 100, remaining: 62,
          usageDetails: [{ modelCode: "search-prime", usage: 31 }, { modelCode: "web-reader", usage: 5 }, { modelCode: "zread", usage: 2 }],
          nextResetTime: DEMO_NOW + 16 * 86_400_000 + 18 * 3_600_000 + 27 * 60_000 },
      ],
    },
  };
}

// --demo fixtures for Credits Packs (boosterPack): one active 30k pack, 8.4k left.
export function demoCreditPacks(): any {
  return {
    code: 200, success: true,
    data: {
      remainingPercent: 14, totalBalance: 8400, totalMagnitude: 60000,
      packageCount: 1, unusedPackCount: 1,
      nearestExpireTime: DEMO_NOW + 29 * 86_400_000,
    },
  };
}

export function demoCreditPackProducts(): any {
  return {
    code: 200, success: true,
    data: {
      purchasable: true, maxPurchaseNum: 3, subscriptionVersion: "V3",
      products: [
        { productId: "product-demo10k", productName: "10k credits pack", salePrice: 59, quota: 10000, validityPeriod: 2, validityUnit: "month" },
        { productId: "product-demo30k", productName: "30k credits pack", salePrice: 169, quota: 30000, validityPeriod: 2, validityUnit: "month" },
        { productId: "product-demo70k", productName: "70k credits pack", salePrice: 369, quota: 70000, validityPeriod: 2, validityUnit: "month" },
      ],
    },
  };
}

export function demoCreditPackOrders(tab: string = "ACTIVE"): any {
  const active = [
    { orderId: "demo-order-1", productName: "30k credits pack", totalQuota: 30000, usedQuota: 21600,
      effectiveTime: "2026-09-02 10:12:00", expireTime: z8Stamp(new Date(DEMO_NOW + 29 * 86_400_000)),
      inUse: true, displayStatus: null, refundable: true },
  ];
  const history = [
    { orderId: "demo-order-0", productName: "10k credits pack", totalQuota: 10000, usedQuota: 10000,
      effectiveTime: "2026-06-11 09:00:00", expireTime: "2026-08-11 09:00:00",
      inUse: false, displayStatus: "EXPIRED", refundable: false },
  ];
  return { code: 200, success: true, data: tab.toUpperCase() === "HISTORY" ? history : active };
}

export function demoResets(): any {
  return {
    code: 200, success: true,
    data: {
      customerId: 41002358991004410, targetType: "PERSONAL", organizationId: null, projectId: null,
      lastFiveHourResetTime: "2026-09-11 06:02:16", lastWeekResetTime: null,
      fiveHourResets: [
        { recordId: 910001, expireTime: "2026-10-18 23:59:59", available: false },
        { recordId: 910002, expireTime: "2026-11-07 23:59:59", available: true },
        { recordId: 910003, expireTime: "2026-11-07 23:59:59", available: true },
        { recordId: 910004, expireTime: "2026-11-07 23:59:59", available: true },
      ],
      weekResets: [
        { recordId: 920001, expireTime: "2026-11-07 23:59:59", available: true },
        { recordId: 920002, expireTime: "2026-11-07 23:59:59", available: true },
      ],
    },
  };
}

const DEMO_RATES: Array<[string, number, number]> = [
  ["GLM-5.3-Flash", 1.47e9, 780], ["GLM-5-Turbo", 2.2e8, 60], ["GLM-5.3", 1.5e8, 25],
  ["GLM-5.2", 4.0e7, 8], ["GLM-4.7", 6.0e6, 2],
];

export function demoModelUsage(from: string, to: string): any {
  const spanMs = new Date(to.replace(" ", "T") + "+08:00").getTime() - new Date(from.replace(" ", "T") + "+08:00").getTime();
  const days = Math.max(spanMs / 86_400_000, 1 / 60);
  const list = DEMO_RATES.map(([name, tpd, cpd], i) => {
    const f = 0.75 + 0.5 * (((i * 3 + Math.round(days * 17)) % 7) / 6);
    return {
      modelName: name, sortOrder: i + 1,
      totalTokens: r3(tpd * days * f),
      calls: Math.max(1, Math.round(cpd * days * f)),
    };
  });
  const hourly = days <= 8;
  const step = hourly ? 3_600_000 : 86_400_000;
  const t0 = new Date(from.replace(" ", "T") + "+08:00").getTime();
  const xTime: string[] = [], tokens: number[] = [], calls: number[] = [];
  for (let t = t0; t < t0 + spanMs; t += step) {
    const d = new Date(t + 8 * 3_600_000).toISOString().slice(0, hourly ? 13 : 10).replace("T", " ");
    xTime.push(hourly ? d + ":00" : d);
    tokens.push(r3(1.9e9 / (hourly ? 24 : 1) * (0.8 + 0.4 * ((t / step) % 7) / 6)));
    calls.push(Math.round(860 / (hourly ? 24 : 1) * (0.8 + 0.4 * ((t / step) % 7) / 6)));
  }
  const shareBase = DEMO_RATES.reduce((s, [, tpd]) => s + tpd, 0);
  const perModel = list.map((m, i) => {
    const series = tokens.map((v) => r3(v * (DEMO_RATES[i][1] / shareBase)));
    return { modelName: m.modelName, sortOrder: m.sortOrder, series, sum: series.reduce((s, v) => s + v, 0) };
  });
  return {
    code: 200, success: true,
    data: {
      x_time: xTime, modelCallCount: calls, tokensUsage: tokens,
      totalUsage: {
        totalModelCallCount: list.reduce((s, m) => s + m.calls, 0),
        totalTokensUsage: perModel.reduce((s, m) => s + m.sum, 0),
        modelSummaryList: perModel.map(({ modelName, sum, sortOrder }) => ({ modelName, totalTokens: sum, sortOrder })),
      },
      modelDataList: perModel.map(({ modelName, sortOrder, series, sum }) => ({ modelName, sortOrder, tokensUsage: series, totalTokens: sum })),
      modelSummaryList: perModel.map(({ modelName, sum, sortOrder }) => ({ modelName, totalTokens: sum, sortOrder })),
      granularity: hourly ? "hourly" : "daily",
    },
  };
}

// --demo fixtures for platform billing (platform-charge-zai/bill/day): ~3 weeks of plausible rows.
export function demoBillRows(period: string = "2026-09"): any[] {
  const mk = (day: number, model: string, tt: string, tokens: number, price: string, calls: number): any => ({
    billingNo: `DAY-demo-${period}-${String(day).padStart(2, "0")}-${model}-${tt}`,
    billingDate: `${period}-${String(day).padStart(2, "0")}`,
    apiKey: "demo0000key", productCode: "inference", productName: "模型推理",
    secProductCode: "std", secProductName: "标准模型",
    modelCode: model, modelProductName: `【${model}】模型推理`,
    billingType: "Postpaid", deductedAmount: "0", originalCostPrice: price,
    discountRate: "1", costPrice: price, costUnit: "kToken",
    usageCount: String(tokens), usageExempt: "0", usageUnit: "token",
    apiUsage: calls, settlementAmount: "0", paidAmount: "0",
    giftDeductAmount: "0", unpaidAmount: "0", billingStatus: "Paid",
    tokenType: tt, deductUsage: tokens,
    packageId: "18618203", packageName: "GLM Coding Lite - Yearly",
    cashAmount: "0", thirdParty: "0", discountType: "none",
    paymentType: "Postpaid", creditPayAmount: "0",
  });
  const models: Array<[string, string, string, number, number, string]> = [
    ["glm-5.3-flash", "INPUT", "0.00015", 12_000_000, 420, "3"],
    ["glm-5.3-flash", "CACHE", "0.00003", 55_000_000, 0, "5"],
    ["glm-5.3-flash", "OUTPUT", "0.0006", 3_100_000, 0, "7"],
    ["glm-5.3", "INPUT", "0.001", 2_600_000, 95, "2"],
    ["glm-5.3", "CACHE", "0.0002", 9_800_000, 0, "4"],
    ["glm-5.3", "OUTPUT", "0.004", 640_000, 0, "6"],
    ["glm-5.2", "INPUT", "0.0002", 340_000, 12, "1"],
  ];
  const rows: any[] = [];
  for (let day = 1; day <= 21; day++) {
    const wk = [0, 6].includes(new Date(Date.UTC(2026, 8, day)).getUTCDay()) ? 0.55 : 1;
    for (const [model, tt, price, tok, calls, seed] of models) {
      const f = (0.6 + 0.8 * (((day * 7 + Number(seed) * 3) % 11) / 10)) * wk;
      rows.push(mk(day, model, tt, Math.round(tok * f), price, Math.max(1, Math.round(calls * f))));
    }
  }
  rows.push({ ...mk(15, "web-reader", "NORMAL", 0, "0.01", 8),
    productCode: "web-reader", modelCode: "web-reader", modelProductName: "【web-reader】网络读库",
    usageUnit: "time", costUnit: "time", usageCount: "8", tokenType: "" });
  return rows;
}

export function demoBill(period: string = "2026-09", pageNum = 1, pageSize = 100): any {
  const all = demoBillRows(period);
  const start = (pageNum - 1) * pageSize;
  return {
    code: 200, msg: "Operation successful", success: true,
    data: {
      current: pageNum, size: pageSize, total: all.length,
      pages: Math.ceil(all.length / pageSize) || 1,
      records: all.slice(start, start + pageSize),
    },
  };
}

const TTY = process.stdout.isTTY || args.includes("--color");
const c = (code: string, s: string) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = (s: string) => c("1", s);
const dim = (s: string) => c("2", s);
const pctColor = (p: number, s: string) => c(p >= 80 ? "31" : p >= 50 ? "33" : "32", s);

// Z.ai's monitor API rejects some clients that omit a bearer prefix, but the
// coding-plan endpoints accept it; keep one consistent Authorization header.
const AUTH = () => ({ Authorization: `Bearer ${ACTIVE_KEY}` });

const AUTH_FAIL_CODES = new Set([401, 403, 500, 1000]);

const API_HINTS: Record<number, string> = {
  1000: `API key rejected — check ${ACTIVE_SOURCE || KEY_SOURCE || "GLM_API_KEY"} (must be a Coding Plan key, not a platform key).`,
  500: "This key has no GLM Coding Plan attached.",
  1113: "Insufficient balance — the key is using platform billing, not plan credits.",
};

// Probe candidate keys once, serially, before any parallel work starts: a
// stale GLM_API_KEY next to a valid ZAI_API_KEY is a common setup, and picking
// the good one up front keeps parallel boosters from fighting over ACTIVE_KEY.
export async function ensureWorkingKey(): Promise<void> {
  if (DEMO || KEY_ENV_EXPLICIT || !ACTIVE_KEY) return;
  const cands = keyCandidates();
  if (cands.length < 2) return; // one key: let the first real request judge it
  for (const cand of cands) {
    const res = await fetch(`${BASE}/quota/limit`, { headers: { Authorization: `Bearer ${cand.key}` } });
    let body: any = null;
    try { body = await res.json(); } catch { /* keep null */ }
    const code = Number(body?.code);
    if (body?.success || !AUTH_FAIL_CODES.has(code) && res.status !== 401 && res.status !== 403) {
      if (cand.name !== ACTIVE_SOURCE) {
        console.error(dim(`  ${ACTIVE_SOURCE} rejected — using ${cand.name}`));
        ACTIVE_SOURCE = cand.name;
      }
      ACTIVE_KEY = cand.key;
      return;
    }
    TRIED.add(cand.key);
  }
  // No candidate worked; leave ACTIVE_KEY as-is so the normal error path reports it.
}

// One request, rotating to another candidate key when the active one is
// rejected (code 401/403/1000) or has no plan attached (500). Returns the last body.
async function apiFetch(url: string, opts: { quiet?: boolean } = {}): Promise<{ status: number; body: any; raw: string; rotatedFrom?: string }> {
  const rejected: string[] = [];
  for (;;) {
    const res = await fetch(url, { headers: AUTH() });
    const raw = await res.text();
    let body: any = null;
    try { body = JSON.parse(raw); } catch { /* non-JSON */ }
    const code = Number(body?.code);
    const authFail = AUTH_FAIL_CODES.has(code) || res.status === 401 || res.status === 403;
    if (!authFail || body?.success) {
      if (rejected.length && !opts.quiet) {
        console.error(dim(`  ${rejected.join(", ")} rejected — using ${ACTIVE_SOURCE}`));
      }
      if (!body?.success && !opts.quiet) {
        console.error(`API error (${res.status}${body?.code ? `/${body.code}` : ""}): ${body?.msg || "response was not JSON"}${API_HINTS[code] ? `\n  ${API_HINTS[code]}` : ""}`);
      }
      return { status: res.status, body, raw, rotatedFrom: rejected.at(-1) };
    }
    const next = KEY_ENV_EXPLICIT ? undefined : keyCandidates().find((c) => !TRIED.has(c.key) && c.key !== ACTIVE_KEY);
    if (!next) {
      if (!opts.quiet) {
        const cands = keyCandidates();
        const tried = [...new Set([...TRIED, ACTIVE_KEY].filter(Boolean).map((k) => keyFingerprint(k!)))];
        const hint = (code === 1000 || code === 401)
          ? (cands.length > 1
            ? `all ${cands.length} keys in env rejected (${tried.join(", ")}) — \`zai-usage keys\` shows each var's status`
            : `API key rejected — check ${ACTIVE_SOURCE || "GLM_API_KEY"} (must be a Coding Plan key, not a platform key).`)
          : API_HINTS[code];
        console.error(`API error (${res.status}${body?.code ? `/${body.code}` : ""}): ${body?.msg || "unknown"}${hint ? `\n  ${hint}` : ""}`);
        if (code === 1000 || code === 401) {
          console.error(dim(`  a key exported in an older shell wins over Settings — open a new terminal after updating it`));
        }
        if (body?.code === 1000) console.error(dim("  a fresh Z.ai key must be exported in THIS shell — a new terminal picks up Settings → Advanced"));
      }
      return { status: res.status, body, raw };
    }
    TRIED.add(ACTIVE_KEY!);
    rejected.push(`${ACTIVE_SOURCE || "key"}(${keyFingerprint(ACTIVE_KEY)})`);
    ACTIVE_KEY = next.key;
    ACTIVE_SOURCE = next.name;
  }
}

async function api(url: string): Promise<any> {
  if (DEMO) {
    if (url.includes("/quota/limit")) return demoQuota();
    if (url.includes("customer-package-reset")) return demoResets();
    if (url.includes("boosterPack/usage/remaining")) return demoCreditPacks();
    if (url.includes("boosterPack/products")) return demoCreditPackProducts();
    if (url.includes("boosterPack/orders")) return demoCreditPackOrders(new URL(url).searchParams.get("tab") || "ACTIVE");
    return { code: 200, success: true, data: {} };
  }
  const { body } = await apiFetch(url);
  if (!body?.success) {
    if (!body) console.error(`API error: no JSON from ${url}`);
    process.exit(1);
  }
  return body;
}

// Best-effort read for endpoints that may be unavailable on a plan/key tier
// (e.g. Credits Packs are personal-only). Returns null instead of exiting.
async function apiOptional(url: string): Promise<any | null> {
  if (DEMO) return api(url);
  try {
    const { body } = await apiFetch(url, { quiet: true });
    return body?.success ? body : null;
  } catch { return null; }
}

export function fmtWhen(ms: number, tz: string, weekday = true): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    ...(weekday ? { weekday: "short" } : {}),
    day: "2-digit", month: "short",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(ms));
}
function fmtIST(ms: number, weekday = true): string {
  return fmtWhen(ms, TZ, weekday);
}

export function rel(ms: number): string {
  const mins = Math.round((ms - Date.now()) / 60000);
  const a = Math.abs(mins);
  const span =
    a < 60 ? `${a}m` :
    a < 1440 ? `${Math.floor(a / 60)}h ${a % 60}m` :
    `${Math.floor(a / 1440)}d ${Math.floor((a % 1440) / 60)}h`;
  return mins >= 0 ? `in ${span}` : `${span} ago`;
}

function resetAt(ms: number): string {
  return `${fmtIST(ms)} ${tzShort(TZ, ms)} (${rel(ms)})`;
}

export function humanTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export function z8Stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(d);
  const g = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const hh = g.hour === "24" ? "00" : g.hour;
  return `${g.year}-${g.month}-${g.day} ${hh}:${g.minute}:${g.second}`;
}

export function parseZ8(s: string): Date {
  return new Date(s.replace(" ", "T") + "+08:00");
}

export function renderTable(headers: string[], rows: string[][], aligns: string[], separators: Set<number> = new Set()): string {
  const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
  const widths = headers.map((h, i) => Math.max(strip(h).length, ...rows.map((r) => strip(r[i] ?? "").length)));
  const rule = (l: string, m: string, r: string) => l + widths.map((w) => "-".repeat(w + 2)).join(m) + r;
  const fmtRow = (r: string[]) =>
    "| " + r.map((cell, i) => {
      const raw = cell.replace(/\x1b\[[0-9;]*m/g, "");
      const padded = aligns[i] === "r" ? raw.trim().padStart(widths[i]) : raw.padEnd(widths[i]);
      return raw === cell ? padded : padded.replace(raw, cell);
    }).join(" | ") + " |";
  const out = [rule("+", "+", "+"), fmtRow(headers), rule("+", "+", "+")];
  rows.forEach((r, i) => {
    out.push(fmtRow(r));
    if (separators.has(i)) out.push(rule("+", "+", "+"));
  });
  out.push(rule("+", "+", "+"));
  return out.join("\n");
}

// ---- quota model -----------------------------------------------------------
// V1/V2 plans report TOKENS_LIMIT rows (token allowances). V3 (since 2026-07-30)
// reports CREDIT_LIMIT rows where `usage` is the credit cap and `currentValue`
// the credits spent. Legacy plans also carry a TIME_LIMIT row for monthly MCP
// tool calls. Window identity is unit+number: 3/5 = 5-hour, 6/1 = weekly.
export type QuotaKind = "credits" | "tokens" | "calls";
export type QuotaWindowId = "5h" | "weekly" | "monthly-tools" | string;

export interface QuotaWindow {
  id: QuotaWindowId;
  type: string;
  kind: QuotaKind;
  label: string;
  percentage: number;
  used: number | null;
  total: number | null;
  remaining: number | null;
  nextResetTime: number | null;
  usageDetails?: Array<{ modelCode: string; usage: number }>;
}

export function quotaKind(l: any): QuotaKind {
  const t = String(l?.type || "").toUpperCase();
  if (t.includes("CREDIT")) return "credits";
  if (t.includes("TIME")) return "calls";
  return "tokens";
}

export function quotaWindowId(l: any): QuotaWindowId {
  const u = Number(l?.unit);
  if (u === 3) return "5h";
  if (u === 6) return "weekly";
  if (u === 5) return "monthly-tools";
  return `unit-${l?.unit ?? "?"}`;
}

export function quotaWindowLabel(l: any): string {
  const u = Number(l?.unit);
  if (u === 3) return "5-hour";
  if (u === 6) return "Weekly";
  if (u === 5) return "Monthly MCP calls";
  return `${l?.type || "limit"} unit=${l?.unit ?? "?"}`;
}

const finiteNum = (v: any): number | null => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? n : null;
};

// Percentage is authoritative when reported; otherwise derive it from the
// counts so both V2 and V3 payloads render sensibly.
export function quotaWindow(l: any): QuotaWindow {
  const total = finiteNum(l?.usage);
  const used = finiteNum(l?.currentValue);
  let percentage = finiteNum(l?.percentage);
  if (percentage == null) {
    percentage = used != null && total != null && total > 0 ? (used / total) * 100 : 0;
  }
  percentage = Math.min(100, Math.max(0, percentage));
  const remaining = finiteNum(l?.remaining) ?? (used != null && total != null ? Math.max(0, total - used) : null);
  return {
    id: quotaWindowId(l),
    type: String(l?.type || ""),
    kind: quotaKind(l),
    label: quotaWindowLabel(l),
    percentage: Math.round(percentage * 10) / 10,
    used, total, remaining,
    nextResetTime: finiteNum(l?.nextResetTime),
    usageDetails: l?.usageDetails,
  };
}

export function quotaWindows(limits: any[]): QuotaWindow[] {
  return (limits || []).map(quotaWindow);
}

export function planLabel(data: any): string {
  const raw = data?.level ?? data?.planName ?? data?.plan ?? data?.planType
    ?? data?.plan_type ?? data?.packageName ?? data?.subscriptionName;
  if (raw == null || raw === "") return "UNKNOWN";
  return String(raw).replace(/^GLM[\s-]*Coding[\s-]*/i, "").toUpperCase();
}

export function isCreditPlan(limits: any[]): boolean {
  return (limits || []).some((l) => quotaKind(l) === "credits");
}

const unitNoun = (w: QuotaWindow): string =>
  w.kind === "credits" ? "credits" : w.kind === "calls" ? "calls" : "tokens";

// Human title for a window: "5-hour credits", "weekly tokens", "Monthly MCP calls".
export function quotaTitle(w: QuotaWindow): string {
  if (w.id === "monthly-tools") return "Monthly MCP calls";
  const label = w.label.toLowerCase().replace(/^5-hour$/, "5-hour");
  return `${label} ${unitNoun(w)}`;
}

const n0 = (n: number): string => Math.round(n).toLocaleString("en-US");

// "5,640/12,000 credits · 6,360 left"
export function quotaCounts(w: QuotaWindow, { compact = false } = {}): string {
  if (w.used == null && w.total == null) return "";
  const noun = unitNoun(w);
  // Some plans (LITE) report only a percentage for the 5-hour window.
  if (w.total == null) return `${n0(w.used ?? 0)} ${noun} used`;
  const head = `${w.used != null ? n0(w.used) : "0"}/${n0(w.total)} ${noun}`;
  if (compact) return `${head} used`;
  return w.remaining != null ? `${head}, ${n0(w.remaining)} left` : head;
}

export function inPeakWindow(d = new Date()): boolean {
  const g = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short", hour: "2-digit", hour12: false })
      .formatToParts(d).map((x) => [x.type, x.value])
  );
  const h = +(g.hour === "24" ? "0" : g.hour);
  return !["Sat", "Sun"].includes(g.weekday) && h >= 14 && h < 18;
}

export function bar(pct: number, width = 20): string {
  const filled = Math.round((Math.min(100, Math.max(0, pct)) / 100) * width);
  if (TTY) {
    const col = pct >= 80 ? "\x1b[31m" : pct >= 50 ? "\x1b[33m" : "\x1b[32m";
    return `${col}${"█".repeat(filled)}\x1b[0m${dim("░".repeat(width - filled))}`;
  }
  return "#".repeat(filled) + "-".repeat(width - filled);
}

// ---- credits packs (boosterPack) ------------------------------------------
export interface CreditPackState {
  total: number; magnitude: number; packs: number; unused: number;
  percentLeft: number | null; nearestExpiry: number | null;
}

export function creditPackState(d: any): CreditPackState {
  const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    total: n(d?.totalBalance),
    magnitude: n(d?.totalMagnitude),
    packs: n(d?.packageCount),
    unused: n(d?.unusedPackCount),
    percentLeft: d?.remainingPercent == null ? null : n(d.remainingPercent),
    nearestExpiry: d?.nearestExpireTime == null ? null : n(d.nearestExpireTime) || null,
  };
}

export function creditPackProducts(d: any): Array<{ name: string; quota: number; price: number; months: number | null }> {
  return (d?.products || []).map((p: any) => ({
    name: String(p.productName || p.productId || "pack"),
    quota: Number(p.quota) || 0,
    price: Number(p.salePrice) || 0,
    months: p.validityUnit === "month" && Number(p.validityPeriod) ? Number(p.validityPeriod) : null,
  }));
}

export function creditPackLine(st: CreditPackState): string {
  if (!st.total && !st.packs) return dim("none purchased — CREDIT_LIMIT windows draw only on plan credits");
  const pct = st.percentLeft != null ? `${st.percentLeft}%` : st.magnitude ? `${Math.round((st.total / st.magnitude) * 100)}%` : "?";
  let line = `${n0(st.total)} credits left (${pct})`;
  if (st.packs) line += ` · ${st.packs} pack${st.packs === 1 ? "" : "s"}${st.unused && st.unused !== st.packs ? ` (${st.unused} unused)` : ""}`;
  if (st.nearestExpiry) line += ` · nearest expiry ${fmtIST(st.nearestExpiry, false)} ${tzShort(TZ, st.nearestExpiry)} (${rel(st.nearestExpiry)})`;
  return line;
}

async function fetchBooster() {
  const [remaining, products, active] = await Promise.all([
    apiOptional(`${BOOSTER}/usage/remaining`),
    apiOptional(`${BOOSTER}/products`),
    apiOptional(`${BOOSTER}/orders?tab=ACTIVE`),
  ]);
  return {
    state: creditPackState(remaining?.data),
    products: products?.data ?? null,
    orders: Array.isArray(active?.data) ? active.data : null,
  };
}

export function windowBarLine(w: QuotaWindow): string {
  const name = w.kind === "credits"
    ? (w.id === "weekly" ? "WEEKLY CREDITS" : "5-HOUR CREDITS")
    : w.kind === "tokens"
      ? (w.id === "weekly" ? "WEEKLY QUOTA" : "5-HOUR QUOTA")
      : (w.id === "weekly" ? "WEEKLY WINDOW" : "5-HOUR WINDOW");
  const counts = quotaCounts(w, { compact: true });
  const rate = inPeakWindow()
    ? dim(w.kind === "credits" ? " · peak (full credit rate)" : " · peak hours")
    : dim(w.kind === "credits" ? " · off-peak (½ credit rate)" : " · off-peak (½ rate)");
  const reset = w.nextResetTime ? ` · resets ${resetAt(w.nextResetTime)}` : "";
  return `${bold(name)} [${bar(w.percentage)}] ${pctColor(w.percentage, `${String(Math.round(w.percentage)).padStart(3)}%`)}${counts ? dim(` · ${counts}`) : ""}${reset}${rate}`;
}

async function getQuota() {
  const [body, booster] = await Promise.all([api(`${BASE}/quota/limit`), fetchBooster()]);
  const windows = quotaWindows(body.data?.limits);
  const plan = planLabel(body.data);
  if (jsonOut) {
    console.log(JSON.stringify({
      fetchedAt: new Date().toISOString(),
      plan,
      creditBased: isCreditPlan(body.data?.limits),
      limits: windows,
      creditPacks: { ...booster.state, products: creditPackProducts(booster.products), active: booster.orders },
      raw: body.data,
    }, null, 2));
    process.exit(0);
  }
  console.log(`Plan: ${plan}${isCreditPlan(body.data?.limits) ? dim(" (V3 credits)") : ""}`);
  for (const w of windows.filter((x) => x.kind !== "calls")) console.log(windowBarLine(w));
  for (const w of windows.filter((x) => x.kind === "calls")) {
    let line = `${quotaTitle(w)}: ${Math.round(w.percentage)}% used`;
    const counts = quotaCounts(w);
    if (counts) line += ` (${counts})`;
    if (w.usageDetails?.length) line += " — " + w.usageDetails.map((d) => `${d.modelCode}: ${d.usage}`).join(", ");
    if (w.nextResetTime) line += ` · resets ${resetAt(w.nextResetTime)}`;
    console.log(line);
  }
  if (booster.state.total || booster.state.packs) {
    console.log(bold("CREDITS PACKS") + dim(`  (boosterPack · ${TARGET_TYPE})`));
    console.log(`  ${creditPackLine(booster.state)}`);
  }
}

// Full Credits Packs view: balance, active/history orders, purchasable products.
async function getCredits() {
  const [remaining, products, active, history] = await Promise.all([
    apiOptional(`${BOOSTER}/usage/remaining`),
    apiOptional(`${BOOSTER}/products`),
    apiOptional(`${BOOSTER}/orders?tab=ACTIVE`),
    apiOptional(`${BOOSTER}/orders?tab=HISTORY`),
  ]);
  const st = creditPackState(remaining?.data);
  const act: any[] = Array.isArray(active?.data) ? active.data : [];
  const hist: any[] = Array.isArray(history?.data) ? history.data : [];
  const prods = creditPackProducts(products?.data);
  if (jsonOut) {
    console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), balance: st, products: prods, active: act, history: hist }, null, 2));
    return;
  }
  console.log(bold("CREDITS PACKS") + dim(`  (boosterPack · ${TARGET_TYPE})`));
  if (!remaining && !products) {
    console.log(dim("  not available for this key/plan (Credits Packs are personal-plan only)."));
    return;
  }
  console.log(`  ${creditPackLine(st)}`);
  console.log("");
  const fmtOrder = (o: any) => {
    const used = Number(o.usedQuota) || 0, total = Number(o.totalQuota) || 0;
    const exp = o.expireTime ? parseZ8(String(o.expireTime)).getTime() : null;
    const status = o.inUse ? "in use" : o.displayStatus ? String(o.displayStatus).toLowerCase() : exp && exp < Date.now() ? "expired" : "valid";
    return [String(o.productName || o.orderId || "pack"), `${n0(used)}/${n0(total)}`, status,
      exp ? `${fmtIST(exp, false)} ${tzShort(TZ, exp)}` : "-"];
  };
  console.log(bold("ACTIVE PACKS"));
  if (act.length) console.log(renderTable(["pack", "used/total", "status", "expiry"], act.map(fmtOrder), ["l", "r", "l", "l"]));
  else console.log(dim("  none — plan credits are your only allowance right now"));
  if (hist.length) {
    console.log("");
    console.log(bold("HISTORY"));
    console.log(renderTable(["pack", "used/total", "status", "expiry"], hist.map(fmtOrder), ["l", "r", "l", "l"]));
  }
  if (prods.length) {
    console.log("");
    console.log(bold("BUY") + dim(`  (max ${products?.data?.maxPurchaseNum ?? "—"} per calendar month · personal plans only)`));
    for (const p of prods) console.log(`  ${humanTokens(p.quota).padStart(7)} credits  ${`$${p.price}`.padStart(5)}${p.months ? dim(`  valid ${p.months} months`) : ""}`);
  }
}

function z8Date(d = new Date()): string {
  return z8Stamp(d).slice(0, 10);
}

async function fetchModelUsage(from: string, to: string): Promise<any> {
  if (DEMO) return demoModelUsage(from, to).data;
  const url = `${BASE}/model-usage?startTime=${encodeURIComponent(from).replace(/%20/g, "+")}&endTime=${encodeURIComponent(to).replace(/%20/g, "+")}`;
  return (await api(url)).data;
}

async function getModelUsage() {
  let from: string, to: string;
  const fi = args.indexOf("--from"), ti = args.indexOf("--to");
  if (fi !== -1 && args[fi + 1]) from = args[fi + 1];
  if (ti !== -1 && args[ti + 1]) to = args[ti + 1];
  if (!from || !to) {
    const dateArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const day = dateArg || z8Date();
    from = `${day} 00:00:00`;
    to = `${day} 23:59:59`;
  }
  const d = await fetchModelUsage(from, to);
  if (jsonOut) { console.log(JSON.stringify({ success: true, data: d }, null, 2)); process.exit(0); }
  const times: string[] = d.x_time || [];
  const calls: number[] = d.modelCallCount || [];
  const tokens: number[] = d.tokensUsage || [];
  console.log(`Model usage ${from} → ${to} (${d.granularity}, UTC+8 buckets)`);
  const total = d.totalUsage || {};
  console.log(`Total: ${(total.totalModelCallCount ?? 0).toLocaleString("en-US")} calls · ${humanTokens(total.totalTokensUsage ?? 0)} tokens`);
  for (const m of perModelWindowTokens(d)) {
    console.log(`  ${m.name}: ${humanTokens(m.tok)} tokens`);
  }
  console.log("");
  const maxTok = Math.max(1, ...tokens);
  for (let i = 0; i < times.length; i++) {
    const width = 28;
    const bars = Math.max(tokens[i] > 0 ? 1 : 0, Math.round((tokens[i] / maxTok) * width));
    console.log(`${times[i]}  ${String(calls[i] ?? 0).padStart(4)} calls  ${humanTokens(tokens[i] ?? 0).padStart(8)} tokens  ${"█".repeat(bars)}`);
  }
}

export function startOfMonthUTC8(now: Date): Date {
  const g = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" })
      .formatToParts(now).map((x) => [x.type, x.value])
  );
  return new Date(Date.UTC(+g.year, +g.month - 1, 1, -8, 0, 0));
}

// Per-model tokens inside a requested window. The API's modelSummaryList /
// totalTokens fields stay day-scoped no matter what range you ask for, so the
// only window-scoped source is the per-model bucket series (modelDataList).
export function perModelWindowTokens(u: any): Array<{ name: string; tok: number }> {
  const series: any[] = u?.modelDataList || [];
  if (series.length) {
    return series.map((m) => ({
      name: m.modelName,
      tok: (m.tokensUsage || []).reduce((s: number, v: any) => s + (Number(v) || 0), 0),
    }));
  }
  return (u?.totalUsage?.modelSummaryList || []).map((m: any) => ({ name: m.modelName, tok: Number(m.totalTokens) || 0 }));
}

const WINDOWS: Array<[string, number | "calMonth"]> = [
  ["Hour", 1],
  ["Day (24h)", 24],
  ["Week (7d)", 24 * 7],
  ["Month (30d)", 24 * 30],
  ["Current month", "calMonth"],
];

async function getSummary() {
  const now = new Date();
  const quota = await api(`${BASE}/quota/limit`);
  const five = (quota.data.limits || []).find((x: any) => x.unit === 3);
  const fiveStart = five?.nextResetTime
    ? new Date(Math.min(five.nextResetTime - 5 * 3600_000, now.getTime()))
    : new Date(now.getTime() - 5 * 3600_000);
  const winDefs: Array<[string, Date]> = [
    ["5h Quota", fiveStart],
    ...WINDOWS.map(([label, spec]) => [
      label,
      spec === "calMonth" ? startOfMonthUTC8(now) : new Date(now.getTime() - (spec as number) * 3600_000),
    ] as [string, Date]),
  ];
  const [resets, booster, ...usages] = await Promise.all([
    api(RESETS_URL),
    fetchBooster(),
    ...winDefs.map(([, start]) => fetchModelUsage(z8Stamp(start), z8Stamp(now))),
  ]);

  if (jsonOut) {
    console.log(JSON.stringify({
      fetchedAt: now.toISOString(),
      fiveHourWindow: { start: fiveStart.toISOString(), end: now.toISOString() },
      plan: planLabel(quota.data),
      quota: quota.data,
      limits: quotaWindows(quota.data?.limits),
      resetPacks: resets.data,
      creditPacks: booster.state,
      windows: Object.fromEntries(winDefs.map(([label], i) => [label, usages[i]])),
    }, null, 2));
    process.exit(0);
  }

  console.log(bold(`Z.AI GLM Coding Plan — ${planLabel(quota.data)}${isCreditPlan(quota.data?.limits) ? " · V3 credits" : ""} · as of ${fmtIST(now.getTime(), false)} ${tzShort(TZ, now.getTime())}`));
  const fhl = windowBarLine(quotaWindows(quota.data.limits)[0] ?? null) || null;
  if (fhl) console.log(fhl);
  console.log("");

  // Model usage matrix: models x windows
  console.log(bold("MODEL USAGE") + dim("  (5h quota window · rolling windows · current month · UTC+8 · tokens with % share)"));
  const winMaps = usages.map((u) => {
    const per = perModelWindowTokens(u);
    const sum = per.reduce((s, m) => s + m.tok, 0);
    return new Map(per.map((m) => [m.name, { tok: m.tok, pct: sum ? Math.round((m.tok / sum) * 100) : 0 }]));
  });
  const monthTok = winMaps[winDefs.findIndex(([l]) => l === "Month (30d)")];
  const allModels = [...new Set(winMaps.flatMap((m) => [...m.keys()]))]
    .sort((a, b) => (monthTok.get(b)?.tok ?? 0) - (monthTok.get(a)?.tok ?? 0) || a.localeCompare(b));
  const cell = (i: number, name: string) => {
    const mm = winMaps[i].get(name);
    return mm && mm.tok > 0 ? `${humanTokens(mm.tok)} ${String(mm.pct).padStart(3)}%` : dim("-");
  };
  const headers = ["model", ...winDefs.map(([l]) => l)];
  const rows: string[][] = allModels.map((name) => [name, ...winDefs.map((_, i) => cell(i, name))]);
  const totalTok = usages.map((u) => humanTokens(u.totalUsage?.totalTokensUsage ?? 0));
  const totalCalls = usages.map((u) => (u.totalUsage?.totalModelCallCount ?? 0).toLocaleString("en-US"));
  rows.push([bold("TOTAL tokens"), ...totalTok]);
  rows.push([bold("TOTAL calls"), ...totalCalls]);
  const aligns = ["l", ...winDefs.map(() => "r")];
  const seps = new Set<number>([rows.length - 3, rows.length - 2]);
  console.log(renderTable(headers, rows, aligns, seps));
  console.log("");



  // Quota section
  console.log(bold("QUOTA"));
  for (const w of quotaWindows(quota.data?.limits)) {
    const label = quotaTitle(w).padEnd(22);
    const detail = quotaCounts(w);
    const reset = w.nextResetTime ? ` · resets ${resetAt(w.nextResetTime)}` : "";
    console.log(`  ${label} ${pctColor(w.percentage, `${String(Math.round(w.percentage)).padStart(3)}%`)}${detail ? dim(` (${detail})`) : ""}${reset}`);
  }
  console.log("");
  if (booster.state.total || booster.state.packs) {
    console.log(bold("CREDITS PACKS") + dim(`  (boosterPack · ${TARGET_TYPE})`));
    console.log(`  ${creditPackLine(booster.state)}`);
    const buyLine = creditPackProducts(booster.products);
    if (buyLine.length) console.log(dim(`  buy: ${buyLine.map((p) => `${humanTokens(p.quota)} $${p.price}`).join(" · ")}`));
    console.log("");
  }

  // Reset packs section
  const rd = resets.data || {};
  const fmtPack = (list: any[]) => {
    const avail = (list || []).filter((r) => r.available);
    const expired = (list || []).filter((r) => !r.available);
    const next = avail.sort((a, b) => parseZ8(a.expireTime).getTime() - parseZ8(b.expireTime).getTime())[0];
    let s = `${avail.length} available`;
    if (next) s += ` · nearest expiry ${fmtIST(parseZ8(next.expireTime).getTime(), false)} ${tzShort(TZ, parseZ8(next.expireTime).getTime())} (${rel(parseZ8(next.expireTime).getTime())})`;
    if (expired.length) s += dim(` · ${expired.length} used/expired`);
    return s;
  };
  console.log(bold("RESET PACKS") + dim(`  (customer-package-reset · ${TARGET_TYPE})`));
  console.log(`  5-hour resets:  ${fmtPack(rd.fiveHourResets)}`);
  console.log(`  weekly resets:  ${fmtPack(rd.weekResets)}`);
  const last5 = rd.lastFiveHourResetTime ? parseZ8(rd.lastFiveHourResetTime) : null;
  if (last5) console.log(dim(`  last 5h auto-reset: ${fmtIST(last5.getTime(), false)} ${tzShort(TZ, last5.getTime())} (${rel(last5.getTime())})`));
  if (rd.lastWeekResetTime) {
    const lw = parseZ8(rd.lastWeekResetTime);
    console.log(dim(`  last weekly auto-reset: ${fmtIST(lw.getTime(), false)} ${tzShort(TZ, lw.getTime())} (${rel(lw.getTime())})`));
  }
  try {
    const rw = runwayDetails(quota.data, resets.data);
    if (rw.length) {
      console.log("");
      console.log(bold("RUNWAY") + dim("  (burn-rate projections)"));
      for (const r of rw) console.log(`  ${r.name.padEnd(15)} ${r.used.padStart(7)}  ${r.detail}${r.risk === "warn" ? "  ⚠" : ""}`);
    }
  } catch { /* runway is best-effort */ }
}

const BILL_URL = "https://api.z.ai/api/platform-charge-zai/bill/day";

export function billCustomerId(resets: any): string | null {
  const id = resets?.data?.customerId;
  if (id == null) return null;
  const s = String(id).trim();
  return /^\d+$/.test(s) ? s : null;
}

// customerId exceeds Number.MAX_SAFE_INTEGER, so it must be lifted from the raw
// response text — JSON.parse would silently round it to a different account.
export function extractCustomerId(raw: string): string | null {
  const m = raw.match(/"customerId"\s*:\s*(\d+)/);
  return m ? m[1] : null;
}

const numOf = (v: any): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function rowListCost(r: any): number {
  const div = r.costUnit === "kToken" ? 1000 : 1;
  return numOf(r.usageCount) * numOf(r.costPrice) / div;
}

export function prevPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export interface BillInsights {
  period: string; records: number; days: number;
  listSpend: number; cashPaid: number; creditPaid: number; giftCovered: number;
  calls: number; tokens: number; inputTokens: number; cacheTokens: number; outputTokens: number;
  cacheSavings: number; cacheListCost: number;
  costPerMTok: number | null;
  byDay: Array<{ day: string; list: number; calls: number; tokens: number }>;
  byModel: Array<{ model: string; list: number; calls: number; tokens: number }>;
  peakDay: { day: string; list: number } | null;
  prevListSpend: number | null; momPct: number | null;
}

export function billInsights(rows: any[], period: string, prevListSpend: number | null = null): BillInsights {
  let listSpend = 0, cashPaid = 0, creditPaid = 0, giftCovered = 0, calls = 0;
  let inputTokens = 0, cacheTokens = 0, outputTokens = 0;
  let cacheSavings = 0, cacheListCost = 0;
  const dayMap = new Map<string, { list: number; calls: number; tokens: number }>();
  const modelMap = new Map<string, { list: number; calls: number; tokens: number }>();
  const inputPriceByModel = new Map<string, number>();
  const cacheRows: Array<{ model: string; tokens: number; price: number }> = [];
  for (const r of rows) {
    const list = rowListCost(r);
    listSpend += list;
    cashPaid += numOf(r.cashAmount);
    creditPaid += numOf(r.creditPayAmount);
    giftCovered += numOf(r.giftDeductAmount);
    calls += numOf(r.apiUsage);
    const model = String(r.modelCode || r.productCode || "other");
    const day = String(r.billingDate || "");
    const tokens = r.usageUnit === "token" ? numOf(r.usageCount) : 0;
    if (r.tokenType === "INPUT") {
      inputTokens += tokens;
      inputPriceByModel.set(model, Math.max(inputPriceByModel.get(model) ?? 0, numOf(r.costPrice)));
    } else if (r.tokenType === "CACHE") {
      cacheTokens += tokens;
      cacheRows.push({ model, tokens, price: numOf(r.costPrice) });
    } else if (r.tokenType === "OUTPUT") {
      outputTokens += tokens;
    }
    const d = dayMap.get(day) ?? { list: 0, calls: 0, tokens: 0 };
    d.list += list; d.calls += numOf(r.apiUsage); d.tokens += tokens;
    dayMap.set(day, d);
    const m = modelMap.get(model) ?? { list: 0, calls: 0, tokens: 0 };
    m.list += list; m.calls += numOf(r.apiUsage); m.tokens += tokens;
    modelMap.set(model, m);
  }
  for (const cr of cacheRows) {
    const ip = inputPriceByModel.get(cr.model) ?? 0;
    const cacheCost = (cr.tokens / 1000) * cr.price;
    cacheListCost += cacheCost;
    if (ip > cr.price) cacheSavings += (cr.tokens / 1000) * (ip - cr.price);
  }
  const tokens = inputTokens + cacheTokens + outputTokens;
  const byDay = [...dayMap.entries()].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day));
  const byModel = [...modelMap.entries()].map(([model, v]) => ({ model, ...v })).sort((a, b) => b.list - a.list);
  const peakDay = byDay.reduce<{ day: string; list: number } | null>((best, d) => (!best || d.list > best.list ? { day: d.day, list: d.list } : best), null);
  const momPct = prevListSpend != null && prevListSpend > 0 ? ((listSpend - prevListSpend) / prevListSpend) * 100 : null;
  return {
    period, records: rows.length, days: byDay.length,
    listSpend, cashPaid, creditPaid, giftCovered, calls, tokens, inputTokens, cacheTokens, outputTokens,
    cacheSavings, cacheListCost,
    costPerMTok: tokens > 0 ? listSpend / (tokens / 1e6) : null,
    byDay, byModel, peakDay, prevListSpend, momPct,
  };
}

async function collectBill(customerId: string, period: string): Promise<any[]> {
  if (DEMO) return demoBillRows(period);
  const out: any[] = [];
  const pageSize = 100;
  for (let page = 1; page <= 60; page++) {
    const url = `${BILL_URL}?customerId=${customerId}&billingPeriod=${period}&pageNum=${page}&pageSize=${pageSize}`;
    const d = (await api(url)).data || {};
    const recs = d.records || [];
    out.push(...recs);
    if (page >= (d.pages || 1) || !recs.length) break;
  }
  return out;
}

const money = (n: number): string => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function getBill() {
  const periodArg = args.find((a, i) => i > 0 && /^\d{4}-\d{2}$/.test(a));
  if (periodArg && !/^202[0-9]-(0[1-9]|1[0-2])$/.test(periodArg)) {
    console.error(`Invalid billing period "${periodArg}" — expected YYYY-MM.`);
    process.exit(1);
  }
  const period = periodArg || z8Date().slice(0, 7);
  let customerId: string | null = null;
  let rows: any[];
  let prevRows: any[] | null = null;
  if (DEMO) {
    customerId = extractCustomerId(JSON.stringify(demoResets()));
    rows = demoBillRows(period);
    const prev = prevPeriod(period);
    prevRows = demoBillRows(prev).map((r) => ({
      ...r,
      billingDate: r.billingDate.replace(/^\d{4}-\d{2}/, prev),
      usageCount: String(Math.round(Number(r.usageCount) * 0.72)),
      apiUsage: Math.round(Number(r.apiUsage) * 0.72),
    }));
  } else {
    const { raw: resetsRaw } = await apiFetch(RESETS_URL);
    customerId = extractCustomerId(resetsRaw);
    if (customerId == null) {
      console.error("Could not discover customerId from customer-package-reset/list — cannot call bill/day.");
      process.exit(1);
    }
    rows = await collectBill(customerId, period);
    prevRows = await collectBill(customerId, prevPeriod(period));
  }
  const prevIns = prevRows ? billInsights(prevRows, prevPeriod(period)) : null;
  const ins = billInsights(rows, period, prevIns ? prevIns.listSpend : null);
  if (jsonOut) {
    console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), period, customerId, rows, insights: ins }, null, 2));
    return;
  }
  console.log(bold(`BILL ${period}`) + dim(`  (platform-charge-zai/bill/day · ${ins.records} rows · ${ins.days} days · UTC+8 billing days)`));
  if (!ins.records) {
    console.log(dim("  No billing records for this period (plan may predate it, or usage was fully covered upstream)."));
    return;
  }
  const billed = ins.cashPaid + ins.creditPaid + ins.giftCovered;
  console.log(`  List-price spend   ${money(ins.listSpend)}${dim("  (pay-as-you-go list value of this usage)")}`);
  console.log(`  Actually billed    ${money(billed)}${dim(`  (cash ${money(ins.cashPaid)} · credits ${money(ins.creditPaid)} · gift ${money(ins.giftCovered)})`)}`);
  console.log(`  Plan-covered       ${money(Math.max(0, ins.listSpend - billed))}${dim("  (list value absorbed by your coding-plan package)")}`);
  console.log(`  Calls ${ins.calls.toLocaleString("en-US")} · Tokens ${humanTokens(ins.tokens)}${dim(`  (in ${humanTokens(ins.inputTokens)} · cache ${humanTokens(ins.cacheTokens)} · out ${humanTokens(ins.outputTokens)})`)}`);
  if (ins.cacheSavings > 0 && ins.cacheSavings + ins.cacheListCost > 0) {
    const off = Math.round((1 - ins.cacheListCost / (ins.cacheSavings + ins.cacheListCost)) * 100);
    console.log(`  Cache savings      ${money(ins.cacheSavings)}${dim(`  (cached tokens billed ${off}% below input list)`)}`);
  }
  if (ins.costPerMTok != null) console.log(`  Blended list cost  ${money(ins.costPerMTok)} per 1M tokens`);
  if (ins.peakDay) console.log(`  Peak day           ${ins.peakDay.day}  (${money(ins.peakDay.list)})`);
  if (ins.momPct != null && ins.prevListSpend != null) {
    console.log(`  MoM                ${ins.momPct >= 0 ? "+" : ""}${ins.momPct.toFixed(1)}%${dim(`  (${money(ins.prevListSpend)} across ${prevPeriod(period)})`)}`);
  }
  console.log("");
  const maxList = Math.max(...ins.byDay.map((d) => d.list), 1e-9);
  for (const d of ins.byDay) {
    const w = Math.max(d.list > 0 ? 1 : 0, Math.round((d.list / maxList) * 28));
    console.log(`${d.day}  ${money(d.list).padStart(9)}  ${String(d.calls).padStart(6)} calls  ${humanTokens(d.tokens).padStart(8)} tokens  ${"█".repeat(w)}`);
  }
  console.log("");
  const mrows = ins.byModel.map((m) => [m.model, humanTokens(m.tokens), m.calls.toLocaleString("en-US"), money(m.list), `${Math.round((m.list / ins.listSpend) * 100)}%`]);
  console.log(renderTable(["model", "tokens", "calls", "list spend", "share"], mrows, ["l", "r", "r", "r", "r"]));
}

const BENEFITS_SCAN_START = "2025-01";
const currentPeriod = (): string => z8Date().slice(0, 7);

export function nextPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

async function fetchMonthTotal(customerId: string, period: string): Promise<number> {
  const url = `${BILL_URL}?customerId=${customerId}&billingPeriod=${period}&pageNum=1&pageSize=1`;
  return Number((await api(url)).data?.total) || 0;
}

export interface BenefitsSummary {
  firstMonth: string | null; lastMonth: string | null; months: number;
  listSpend: number; cashPaid: number; creditPaid: number; giftCovered: number; planCovered: number;
  calls: number; tokens: number; inputTokens: number; cacheTokens: number; outputTokens: number;
  cacheSavings: number; costPerMTok: number | null;
  bestMonth: { period: string; listSpend: number } | null; currentMonthSpend: number;
  byMonth: Array<{ period: string; listSpend: number; calls: number; tokens: number; billed: number }>;
}

export function benefitsSummary(perMonth: Array<{ period: string; insights: BillInsights }>): BenefitsSummary {
  let listSpend = 0, cashPaid = 0, creditPaid = 0, giftCovered = 0, calls = 0;
  let inputTokens = 0, cacheTokens = 0, outputTokens = 0, cacheSavings = 0;
  const byMonth = perMonth.map(({ period, insights: i }) => {
    listSpend += i.listSpend; cashPaid += i.cashPaid; creditPaid += i.creditPaid; giftCovered += i.giftCovered;
    calls += i.calls; inputTokens += i.inputTokens; cacheTokens += i.cacheTokens; outputTokens += i.outputTokens;
    cacheSavings += i.cacheSavings;
    return { period, listSpend: i.listSpend, calls: i.calls, tokens: i.tokens, billed: i.cashPaid + i.creditPaid + i.giftCovered };
  });
  const tokens = inputTokens + cacheTokens + outputTokens;
  const bestMonth = perMonth.reduce<{ period: string; listSpend: number } | null>(
    (b, m) => (!b || m.insights.listSpend > b.listSpend ? { period: m.period, listSpend: m.insights.listSpend } : b), null);
  const billed = cashPaid + creditPaid + giftCovered;
  return {
    firstMonth: byMonth[0]?.period ?? null, lastMonth: byMonth[byMonth.length - 1]?.period ?? null, months: byMonth.length,
    listSpend, cashPaid, creditPaid, giftCovered, planCovered: Math.max(0, listSpend - billed),
    calls, tokens, inputTokens, cacheTokens, outputTokens,
    cacheSavings, costPerMTok: tokens > 0 ? listSpend / (tokens / 1e6) : null,
    bestMonth, currentMonthSpend: byMonth[byMonth.length - 1]?.listSpend ?? 0, byMonth,
  };
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MONTHS_SHORT[(m || 1) - 1]} ${y}`;
}

async function gatherBenefits(since: string): Promise<{ customerId: string | null; perMonth: Array<{ period: string; insights: BillInsights }>; rowsByMonth: Map<string, any[]> }> {
  let customerId: string | null = null;
  let perMonth: Array<{ period: string; insights: BillInsights }>;
  const rowsByMonth = new Map<string, any[]>();
  if (DEMO) {
    customerId = extractCustomerId(JSON.stringify(demoResets()));
    const scale: Record<string, number> = { "2026-07": 0.4, "2026-08": 0.72, "2026-09": 1 };
    for (const [m, f] of Object.entries(scale)) rowsByMonth.set(m, demoRowsScaled(m, f));
    perMonth = [...rowsByMonth].map(([period, rows]) => ({ period, insights: billInsights(rows, period) }));
  } else {
    const { raw: resetsRaw } = await apiFetch(RESETS_URL);
    customerId = extractCustomerId(resetsRaw);
    if (customerId == null) {
      console.error("Could not discover customerId from customer-package-reset/list — cannot scan billing history.");
      process.exit(1);
    }
    perMonth = [];
    for (const [period, rows] of await scanMonths(customerId, since)) {
      rowsByMonth.set(period, rows);
      perMonth.push({ period, insights: billInsights(rows, period) });
    }
  }
  return { customerId, perMonth, rowsByMonth };
}

async function getBenefits() {
  const si = args.indexOf("--since");
  const since = si > -1 && /^\d{4}-\d{2}$/.test(args[si + 1] || "") ? args[si + 1] : BENEFITS_SCAN_START;
  const { customerId, perMonth } = await gatherBenefits(since);
  const sum = benefitsSummary(perMonth);
  if (jsonOut) {
    console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), customerId, scanStart: since, benefits: sum }, null, 2));
    return;
  }
  if (!sum.months) {
    console.log(bold("CODING PLAN BENEFITS") + dim("  — no billing history found" + (since !== BENEFITS_SCAN_START ? ` since ${since}` : "")));
    return;
  }
  console.log(bold("CODING PLAN BENEFITS") + dim(`  (${monthLabel(sum.firstMonth!)} → ${monthLabel(sum.lastMonth!)} · ${sum.months} billed months)`));
  console.log(`  Used list value    ${money(sum.listSpend)}${dim("  (pay-as-you-go value of everything you ran)")}`);
  const paid = sum.cashPaid + sum.creditPaid + sum.giftCovered;
  console.log(`  Actually paid      ${money(paid)}${dim(`  (cash ${money(sum.cashPaid)} · credits ${money(sum.creditPaid)} · gift ${money(sum.giftCovered)})`)}`);
  if (sum.listSpend > 0) {
    console.log(`  Plan covered       ${money(sum.planCovered)}${dim(`  (${Math.round((sum.planCovered / sum.listSpend) * 100)}% of list value absorbed by your plan)`)}`);
  }
  console.log(`  Usage              ${sum.calls.toLocaleString("en-US")} calls · ${humanTokens(sum.tokens)} tokens${dim(`  (in ${humanTokens(sum.inputTokens)} · cache ${humanTokens(sum.cacheTokens)} · out ${humanTokens(sum.outputTokens)})`)}`);
  if (sum.cacheSavings > 0) {
    console.log(`  Cache savings      ${money(sum.cacheSavings)}${dim(`  · blended ${money(sum.costPerMTok ?? 0)} per 1M tokens (list)`)}`);
  }
  if (sum.bestMonth) {
    console.log(`  Biggest month      ${monthLabel(sum.bestMonth.period)} (${money(sum.bestMonth.listSpend)})${dim(`  · current month so far ${money(sum.currentMonthSpend)}`)}`);
  }
}

// ---- Behavioral insights (week / month) ----

type Kind = "week" | "month";

export function z8Day(offsetDays: number, base: Date = new Date()): string {
  return z8Stamp(new Date(base.getTime() + offsetDays * 86_400_000)).slice(0, 10);
}

export function spansFor(kind: Kind): { curFrom: string; curTo: string; prevFrom: string; prevTo: string } {
  if (kind === "week") {
    return { curFrom: z8Day(-6), curTo: z8Day(0), prevFrom: z8Day(-13), prevTo: z8Day(-7) };
  }
  const today = z8Day(0);
  const cm = today.slice(0, 7);
  const dayNum = Number(today.slice(8, 10));
  const pm = prevPeriod(cm);
  const dim = new Date(Number(pm.slice(0, 4)), Number(pm.slice(5, 7)), 0).getDate();
  return { curFrom: `${cm}-01`, curTo: today, prevFrom: `${pm}-01`, prevTo: `${pm}-${String(Math.min(dayNum, dim)).padStart(2, "0")}` };
}

export interface PeriodStats {
  from: string; to: string; spanDays: number; days: number;
  tokens: number; calls: number; input: number; cache: number; output: number;
  cacheShare: number; outputShare: number; nonFlashShare: number;
  listSpend: number; billed: number;
  callsPerActiveDay: number; biggestDayShare: number;
  topModel: { model: string; share: number } | null;
}

export function describePeriod(i: BillInsights, from: string, to: string): PeriodStats {
  const spanDays = Math.round((parseZ8(`${to} 12:00:00`).getTime() - parseZ8(`${from} 12:00:00`).getTime()) / 86_400_000) + 1;
  const tokens = i.tokens || 0;
  const flash = i.byModel.filter((m) => m.model.includes("flash")).reduce((s, m) => s + m.tokens, 0);
  const top = [...i.byModel].sort((a, b) => b.tokens - a.tokens)[0];
  return {
    from, to, spanDays, days: i.days,
    tokens, calls: i.calls, input: i.inputTokens, cache: i.cacheTokens, output: i.outputTokens,
    cacheShare: tokens ? i.cacheTokens / tokens : 0,
    outputShare: tokens ? i.outputTokens / tokens : 0,
    nonFlashShare: tokens ? 1 - flash / tokens : 0,
    listSpend: i.listSpend,
    billed: i.cashPaid + i.creditPaid + i.giftCovered,
    callsPerActiveDay: i.days ? Math.round(i.calls / i.days) : 0,
    biggestDayShare: tokens && i.byDay.length ? Math.max(...i.byDay.map((d) => d.tokens)) / tokens : 0,
    topModel: top && tokens ? { model: top.model, share: top.tokens / tokens } : null,
  };
}

export interface Tip { icon: string; text: string }
const pctS = (x: number) => `${Math.round(x * 100)}%`;

export function buildTips(
  cur: PeriodStats, prev: PeriodStats | null,
  ctx: { peak: { share: number; sampleTokens: number; hours?: number } | null; packs: any; kind: Kind; quota?: any },
): Tip[] {
  const tips: Tip[] = [];
  const push = (icon: string, text: string) => { if (tips.length < 4) tips.push({ icon, text }); };

  // 1. Reset packs expiring unused (factual, high signal)
  const rd = ctx.packs?.data || {};
  const avail = [...(rd.fiveHourResets || []), ...(rd.weekResets || [])].filter((r: any) => r.available);
  const nearest = avail.map((r: any) => parseZ8(r.expireTime).getTime()).sort((a, b) => a - b)[0];
  if (nearest) {
    const daysLeft = Math.round((nearest - Date.now()) / 86_400_000);
    if (daysLeft <= 60) {
      const five = (rd.fiveHourResets || []).filter((r: any) => r.available).length;
      const week = (rd.weekResets || []).filter((r: any) => r.available).length;
      push("📦", `${avail.length} reset pack${avail.length === 1 ? "" : "s"} (5h×${five}, weekly×${week}) sit unused — nearest expires ${dayLabel(z8Stamp(new Date(nearest)).slice(0, 10))} (in ${daysLeft}d). Schedule a heavy batch day before they lapse.`);
    }
  }

  // 2. Peak-window burn (48h hourly sample)
  if (ctx.peak && ctx.peak.share >= 0.3 && ctx.peak.sampleTokens > 1e7) {
    push("🌙", `${pctS(ctx.peak.share)} of the last 7d tokens burned in peak window (14:00–18:00 UTC+8 Mon–Fri) — peak charges the full credit rate; off-peak is half. Shift batch jobs off-peak.`);
  }

  // 3. Cache-share drop
  if (prev && cur.tokens > 1e7 && prev.tokens > 1e7 && cur.cacheShare < prev.cacheShare - 0.03) {
    push("🧠", `Cache share fell ${pctS(prev.cacheShare)} → ${pctS(cur.cacheShare)} — keep system prompts stable and avoid mid-thread edits; every invalidated prefix re-reads at full input price.`);
  }

  // 4. Premium-model drift
  if (prev && cur.nonFlashShare > 0.08 && cur.nonFlashShare > prev.nonFlashShare + 0.02) {
    push("🔀", `Non-flash models took ${pctS(cur.nonFlashShare)} of tokens (was ${pctS(prev.nonFlashShare)}) — flash handles most coding traffic at 0.4× peak quota; route heavy agentic loops to it.`);
  }

  // 5. Many-small-turns pattern
  if (prev && prev.calls > 500 && cur.calls > 0) {
    const callsUp = cur.calls / prev.calls - 1;
    const tpcCur = cur.tokens / cur.calls, tpcPrev = prev.tokens / prev.calls;
    const tpcDown = tpcPrev ? 1 - tpcCur / tpcPrev : 0;
    if (callsUp > 0.15 && tpcDown > 0.15) {
      push("🧩", `Calls +${Math.round(callsUp * 100)}% but tokens/call −${Math.round(tpcDown * 100)}% — many small turns; batching related edits into one pass cuts repeated context re-reads.`);
    }
  }

  // 6. Single-day concentration
  if (cur.biggestDayShare > 0.35 && cur.spanDays >= 5) {
    push("📊", `One day carried ${pctS(cur.biggestDayShare)} of the period's tokens — evening out load avoids 5h-window walls and reset dead time.`);
  }

  // 7. Output spike
  if (prev && cur.outputShare > 0.03 && cur.outputShare > prev.outputShare * 1.5) {
    push("💬", `Output share jumped to ${pctS(cur.outputShare)} (was ${pctS(prev.outputShare)}) — generation is the priciest token class; tighten answers or draft with flash.`);
  }

  // 8. Month pace
  if (ctx.kind === "month" && cur.spanDays >= 3 && prev && prev.listSpend > 0 && cur.listSpend > 0) {
    const dimCur = new Date(Number(cur.to.slice(0, 4)), Number(cur.to.slice(5, 7)), 0).getDate();
    const proj = (cur.listSpend / cur.spanDays) * dimCur;
    push("📅", `MTD list value ${money(cur.listSpend)} is ${Math.round((cur.listSpend / prev.listSpend) * 100)}% of the same span last month — full-month pace ≈ ${money(proj)}.`);
  }

  // 9. Spend spike (possible runaway loop)
  if (prev && prev.listSpend > 20 && cur.listSpend > prev.listSpend * 3) {
    push("💸", `List value jumped ${money(prev.listSpend)} → ${money(cur.listSpend)} (3×) — check for a runaway agent loop or a pricier model mix before it compounds.`);
  }

  // 10. Monthly tool-call budget projection
  const tl = ctx.quota?.data?.limits?.find((l: any) => l.unit === 5);
  if (tl && Number(tl.usage) > 0 && tl.currentValue != null && tl.nextResetTime) {
    const total = Number(tl.usage), used = Number(tl.currentValue) || 0;
    const daysLeft = Math.max(0, (Number(tl.nextResetTime) - Date.now()) / 86_400_000);
    const projected = Math.round((used / Math.max(1, 30 - daysLeft)) * 30);
    if (projected >= total && used > 0) {
      push("🛠️", `Monthly tool calls pacing ~${projected}/${total} — will run dry before reset (${rel(Number(tl.nextResetTime))}); shift search/reader work to local fetchers.`);
    }
  }

  if (!tips.length) push("✅", "No waste detected — cache share healthy, model mix lean, no packs expiring, load well spread.");
  return tips;
}

async function peakShareSweep(days = 7): Promise<{ share: number; sampleTokens: number; hours: number } | null> {
  if (DEMO) return { share: 0.41, sampleTokens: 4.2e9, hours: days * 24 };
  const byHour = new Map<string, number>();
  const now = Date.now();
  const spanMs = 46 * 3_600_000;
  for (let endT = now; endT > now - days * 86_400_000; endT -= spanMs) {
    const startT = Math.max(endT - spanMs, now - days * 86_400_000);
    try {
      const from = `${z8Stamp(new Date(startT)).slice(0, 13)}:00:00`;
      const to = z8Stamp(new Date(endT));
      const url = `${BASE}/model-usage?startTime=${encodeURIComponent(from).replace(/%20/g, "+")}&endTime=${encodeURIComponent(to).replace(/%20/g, "+")}`;
      const d = (await api(url)).data || {};
      if (d.granularity !== "hourly") continue;
      const times: string[] = d.x_time || [];
      const toks: number[] = d.tokensUsage || [];
      times.forEach((t, i) => { const k = t.slice(0, 13); if (!byHour.has(k)) byHour.set(k, toks[i] || 0); });
    } catch { /* sweep is best-effort */ }
  }
  if (!byHour.size) return null;
  let peak = 0, total = 0;
  for (const [k, tok] of byHour) {
    total += tok;
    if (inPeakWindow(parseZ8(`${k}:00`))) peak += tok;
  }
  return total > 0 ? { share: peak / total, sampleTokens: total, hours: byHour.size } : null;
}

async function peakShare48h(): Promise<{ share: number; sampleTokens: number; hours?: number } | null> {
  if (DEMO) return { share: 0.41, sampleTokens: 1.1e9 };
  try {
    const from = z8Stamp(new Date(Date.now() - 48 * 3_600_000));
    const to = z8Stamp(new Date());
    const url = `${BASE}/model-usage?startTime=${encodeURIComponent(from).replace(/%20/g, "+")}&endTime=${encodeURIComponent(to).replace(/%20/g, "+")}`;
    const d = (await api(url)).data || {};
    const times: string[] = d.x_time || [];
    const toks: number[] = d.tokensUsage || [];
    if (!times.length || d.granularity !== "hourly") return null;
    let peak = 0, total = 0;
    times.forEach((t, i) => {
      const tok = toks[i] || 0;
      total += tok;
      if (inPeakWindow(parseZ8(t.length === 16 ? `${t}:00` : t))) peak += tok;
    });
    return total > 0 ? { share: peak / total, sampleTokens: total } : null;
  } catch {
    return null;
  }
}

export function demoRowsScaled(period: string, factor: number): any[] {
  return demoBillRows(period).map((r) => ({
    ...r,
    usageCount: String(Math.round(Number(r.usageCount) * factor)),
    apiUsage: Math.max(1, Math.round(Number(r.apiUsage) * factor)),
  }));
}

function insightsPayload(kind: Kind, cur: PeriodStats, prev: PeriodStats | null, peak: { share: number; sampleTokens: number; hours?: number } | null, packs: any, quota: any) {
  const rd = packs?.data || {};
  const avail = [...(rd.fiveHourResets || []), ...(rd.weekResets || [])].filter((r: any) => r.available);
  const nearestExpiry = avail.length ? z8Stamp(new Date(Math.min(...avail.map((r: any) => parseZ8(r.expireTime).getTime())))).slice(0, 10) : null;
  return {
    kind,
    current: cur,
    previous: prev,
    deltas: prev && prev.tokens ? {
      tokensPct: Math.round((cur.tokens / prev.tokens - 1) * 100),
      callsPct: Math.round((cur.calls / prev.calls - 1) * 100),
      cacheSharePts: Math.round((cur.cacheShare - prev.cacheShare) * 100),
      listSpendPct: Math.round((cur.listSpend / prev.listSpend - 1) * 100),
    } : null,
    peakSample: peak,
    resetPacks: { fiveHourAvailable: (rd.fiveHourResets || []).filter((r: any) => r.available).length, weekAvailable: (rd.weekResets || []).filter((r: any) => r.available).length, nearestExpiry },
  };
}

async function aiCoach(payload: unknown, demo: boolean): Promise<string | null> {
  if (demo) {
    return "Token burn is up modestly, driven almost entirely by flash at a stable cache share — the cheap path. Peaks are real but contained, and nothing is quietly expiring.\n- Move the two heaviest daily blocks 30 minutes apart to dodge 5h-window walls\n- Two weekly reset packs expire Nov 7 unused — schedule a heavy batch day before then\n- 41% of sampled tokens burned in peak window; cron before 14:00 UTC+8 costs 1/3 the quota";
  }
  const base = process.env.GLM_BASE_URL || "https://api.z.ai/api/coding/paas/v4";
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ACTIVE_KEY}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model: "glm-5.3-flash",
        thinking: { type: "disabled" },
        temperature: 0.3,
        max_tokens: 400,
        messages: [
          { role: "system", content: "You are the usage coach inside zai-usage, a terminal CLI for the Z.ai GLM Coding Plan. You receive aggregate usage metrics only (never message content). Reply with: one 2-sentence trend narrative, then at most 3 concrete one-line tips. Plain text, no markdown, no emoji, no praise, no filler. Max 120 words." },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const text: string | undefined = body?.choices?.[0]?.message?.content?.trim();
    return text && text.length > 20 ? text : null;
  } catch {
    return null;
  }
}

const indentBlock = (t: string) => t.split("\n").map((l) => `  ${l}`).join("\n");
function dayLabel(iso: string): string {
  const m = Number(iso.slice(5, 7));
  return `${MONTHS_SHORT[m - 1]} ${Number(iso.slice(8, 10))}`;
}

async function getInsights(kind: Kind) {
  const noAi = args.includes("--no-ai");
  const sp = spansFor(kind);
  let customerId: string | null = null;
  let cur: PeriodStats, prev: PeriodStats | null = null;
  let peak: { share: number; sampleTokens: number; hours?: number } | null = null;
  let packs: any = null;
  let quota: any = null;

  if (DEMO) {
    customerId = extractCustomerId(JSON.stringify(demoResets()));
    const monthsCache = new Map<string, any[]>();
    const getMonth = (m: string) => m === "2026-09" ? demoBillRows(m) : demoRowsScaled(m, 0.72);
    const inRange = (rows: any[], a: string, b: string) => rows.filter((r) => r.billingDate >= a && r.billingDate <= b);
    const monthOf = (m: string) => monthsCache.has(m) ? monthsCache.get(m)! : (monthsCache.set(m, getMonth(m)), monthsCache.get(m)!);
    cur = describePeriod(billInsights(inRange(monthOf(sp.curFrom.slice(0, 7)), sp.curFrom, sp.curTo), sp.curFrom.slice(0, 7)), sp.curFrom, sp.curTo);
    prev = describePeriod(billInsights(inRange(monthOf(sp.prevFrom.slice(0, 7)), sp.prevFrom, sp.prevTo), sp.prevFrom.slice(0, 7)), sp.prevFrom, sp.prevTo);
    peak = await peakShareSweep(7);
    packs = demoResets();
    quota = demoQuota();
  } else {
    const { raw: resetsRaw } = await apiFetch(RESETS_URL);
    customerId = extractCustomerId(resetsRaw);
    if (customerId == null) {
      console.error("Could not discover customerId from customer-package-reset/list.");
      process.exit(1);
    }
    packs = await api(RESETS_URL);
    peak = await peakShareSweep(7);
    quota = await api(`${BASE}/quota/limit`);
    const cache = new Map<string, Promise<any[]>>();
    const getMonth = (m: string) => {
      if (!cache.has(m)) cache.set(m, collectBill(customerId!, m));
      return cache.get(m)!;
    };
    const inRange = async (a: string, b: string) => {
      const months = [...new Set([a.slice(0, 7), b.slice(0, 7)])];
      return (await Promise.all(months.map((m) => getMonth(m)))).flat()
        .filter((r) => r.billingDate >= a && r.billingDate <= b);
    };
    const curRows = await inRange(sp.curFrom, sp.curTo);
    const prevRows = await inRange(sp.prevFrom, sp.prevTo);
    cur = describePeriod(billInsights(curRows, sp.curFrom.slice(0, 7)), sp.curFrom, sp.curTo);
    prev = prevRows.length ? describePeriod(billInsights(prevRows, sp.prevFrom.slice(0, 7)), sp.prevFrom, sp.prevTo) : null;
  }

  const payload = insightsPayload(kind, cur, prev, peak, packs, quota);
  const tips = buildTips(cur, prev, { peak, packs, kind, quota });
  const aiWanted = !noAi && (!!ACTIVE_KEY || DEMO);
  const ai = aiWanted ? await aiCoach(payload, DEMO) : null;

  if (args.includes("--markdown")) {
    console.log(renderMarkdownDigest(kind, sp, cur, prev, tips, ai));
    return;
  }
  if (jsonOut) {
    console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), kind, customerId, spans: sp, current: cur, previous: prev, peakSample: peak, tips, ai, aiRequested: !noAi }, null, 2));
    return;
  }

  const title = kind === "week" ? "LAST WEEK" : "MONTH TO DATE";
  console.log(bold(title) + dim(`  (${dayLabel(sp.curFrom)} → ${dayLabel(sp.curTo)} vs ${dayLabel(sp.prevFrom)} → ${dayLabel(sp.prevTo)} · UTC+8 days)`));
  if (!cur.tokens && !(prev && prev.tokens)) {
    console.log(dim("  No usage in either period."));
    return;
  }
  const dLine = (a: number, b: number) => (b ? `(${a >= b ? "+" : ""}${Math.round((a / b - 1) * 100)}%)` : "(new)");
  console.log(`  tokens      ${humanTokens(prev?.tokens ?? 0)} → ${humanTokens(cur.tokens)}  ${dLine(cur.tokens, prev?.tokens ?? 0)}   ·  calls ${((prev?.calls ?? 0)).toLocaleString("en-US")} → ${cur.calls.toLocaleString("en-US")}  ${dLine(cur.calls, prev?.calls ?? 0)}`);
  console.log(`  cache share ${pctS(prev?.cacheShare ?? 0)} → ${pctS(cur.cacheShare)}   ·  output share ${pctS(prev?.outputShare ?? 0)} → ${pctS(cur.outputShare)}`);
  console.log(`  list value  ${money(prev?.listSpend ?? 0)} → ${money(cur.listSpend)}  ${dLine(cur.listSpend, prev?.listSpend ?? 0)}   ·  actually paid ${money(cur.billed)}`);
  console.log(`  active days ${cur.days}/${cur.spanDays} · biggest day ${pctS(cur.biggestDayShare)} of tokens · calls/active-day ${cur.callsPerActiveDay.toLocaleString("en-US")}${cur.topModel ? ` · top ${cur.topModel.model} ${pctS(cur.topModel.share)}` : ""}`);
  if (cur.topModel && prev?.topModel && cur.topModel.model !== prev.topModel.model) {
    console.log(dim(`  top model changed: ${prev.topModel.model} (${pctS(prev.topModel.share)}) → ${cur.topModel.model} (${pctS(cur.topModel.share)})`));
  }
  console.log("");
  if (ai) {
    console.log(bold("AI COACH") + dim("  (glm-5.3-flash · aggregate metrics only — never prompts/code · ~2K tokens of your quota)"));
    console.log(indentBlock(ai));
  } else {
    console.log(bold("TIPS") + dim(noAi ? "  (--no-ai)" : "  (rule-based fallback — AI coach unavailable)"));
    for (const t of tips) console.log(`  ${t.icon}  ${t.text}`);
  }
}

// ---- Planning & data ops (v0.8.0) ----

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let p = from;
  for (let i = 0; i < 120 && p <= to; i++) { out.push(p); p = nextPeriod(p); }
  return out;
}

async function scanMonths(customerId: string, since: string): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  for (const m of monthsBetween(since, currentPeriod())) {
    if ((await fetchMonthTotal(customerId, m)) > 0) map.set(m, await collectBill(customerId, m));
  }
  return map;
}

export interface PriceRow { model: string; tokenType: string; costUnit: string; usageUnit: string; price: number; firstSeen: string; lastSeen: string; samples: number }

export function learnPrices(rows: any[]): PriceRow[] {
  const map = new Map<string, PriceRow>();
  for (const r of rows) {
    const day = String(r.billingDate || "");
    const price = Number(r.costPrice);
    if (!Number.isFinite(price) || !price) continue;
    const key = `${r.modelCode}|${r.tokenType}|${r.costUnit}`;
    const e = map.get(key);
    if (!e) {
      map.set(key, { model: String(r.modelCode || r.productCode || "other"), tokenType: String(r.tokenType || "—"), costUnit: String(r.costUnit || ""), usageUnit: String(r.usageUnit || ""), price, firstSeen: day, lastSeen: day, samples: 1 });
    } else {
      e.samples++;
      if (day && (!e.firstSeen || day < e.firstSeen)) e.firstSeen = day;
      if (day > e.lastSeen) { e.lastSeen = day; e.price = price; }
    }
  }
  return [...map.values()].sort((a, b) => a.model.localeCompare(b.model) || a.tokenType.localeCompare(b.tokenType));
}

async function getPrices() {
  const { rowsByMonth } = await gatherBenefits(BENEFITS_SCAN_START);
  const rows = [...rowsByMonth.values()].flat();
  const prices = learnPrices(rows);
  if (jsonOut) { console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), prices }, null, 2)); return; }
  console.log(bold("LEARNED PRICES") + dim(`  (${rows.length} ledger rows · ${prices.length} price points · last-seen wins)`));
  for (const pr of prices) {
    const unit = pr.costUnit === "kToken" ? `$${(pr.price * 1000).toFixed(4)}/1M tok` : `$${pr.price}/ ${pr.usageUnit || pr.costUnit}`;
    console.log(`  ${pr.model.padEnd(30)} ${pr.tokenType.padEnd(7)} ${unit.padEnd(20)}${dim(` seen ${pr.firstSeen} → ${pr.lastSeen} (${pr.samples}d)`)}`);
  }
}

export function estimateCost(prices: PriceRow[], o: { model: string; inTok: number; cacheTok: number; outTok: number; timeN: number }) {
  const pick = (tt: string) => prices.find((p) => p.model === o.model && p.tokenType === tt);
  const pin = pick("INPUT"), pcache = pick("CACHE"), pout = pick("OUTPUT");
  const ptime = prices.find((p) => p.model === o.model && p.costUnit !== "kToken");
  const lines = [
    { component: "input", tokens: o.inTok, unitPrice: pin ? pin.price : null, cost: pin ? (o.inTok / 1000) * pin.price : null },
    { component: "cache", tokens: o.cacheTok, unitPrice: pcache ? pcache.price : null, cost: pcache ? (o.cacheTok / 1000) * pcache.price : null },
    { component: "output", tokens: o.outTok, unitPrice: pout ? pout.price : null, cost: pout ? (o.outTok / 1000) * pout.price : null },
    { component: "tool-time", tokens: o.timeN, unitPrice: ptime ? ptime.price : null, cost: ptime ? o.timeN * ptime.price : null },
  ];
  return { lines, total: lines.reduce((s2, l) => s2 + (l.cost ?? 0), 0), missing: lines.filter((l) => l.tokens > 0 && l.cost == null).map((l) => l.component) };
}

async function getEstimate() {
  const num = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return 0;
    const m = /^([\d.]+)\s*([KkMmBb]?)$/.exec(String(args[i + 1] ?? ""));
    if (!m) return 0;
    const mult = m[2].toUpperCase() === "K" ? 1e3 : m[2].toUpperCase() === "M" ? 1e6 : m[2].toUpperCase() === "B" ? 1e9 : 1;
    return Number(m[1]) * mult;
  };
  const mi = args.indexOf("--model");
  const model = mi > -1 ? args[mi + 1] : "glm-5.3-flash";
  const { rowsByMonth } = await gatherBenefits(BENEFITS_SCAN_START);
  const prices = learnPrices([...rowsByMonth.values()].flat());
  if (args.includes("--list")) {
    console.log([...new Set(prices.map((x) => x.model))].sort().join("\n"));
    return;
  }
  const r = estimateCost(prices, { model, inTok: num("--in"), cacheTok: num("--cache"), outTok: num("--out"), timeN: num("--time") });
  if (jsonOut) { console.log(JSON.stringify({ model, ...r }, null, 2)); return; }
  console.log(bold(`ESTIMATE ${model}`) + dim("  (list prices learned from your ledger)"));
  if (!r.lines.some((l) => l.tokens > 0)) { console.log(dim("  Nothing to estimate — pass --in/--cache/--out/--time token counts.")); return; }
  for (const l of r.lines) {
    if (l.tokens <= 0) continue;
    const up = l.unitPrice == null ? dim("no learned price") : l.component === "tool-time" ? `$${l.unitPrice}/call` : `$${(l.unitPrice * 1000).toFixed(4)}/1M`;
    console.log(`  ${l.component.padEnd(10)} ${humanTokens(l.tokens).padStart(8)}  ${up.padEnd(22)} = ${l.cost == null ? dim("?") : money(l.cost)}`);
  }
  for (const m of r.missing) console.log(dim(`  ! no learned price for ${m} of ${model} — skipped`));
  console.log(`  ${"-".repeat(44)}`);
  console.log(`  list total ${money(r.total)}  ·  on a covering plan: ${money(0)}`);
}

export const EXPORT_FIELDS = ["billingDate", "modelCode", "tokenType", "usageCount", "usageUnit", "costPrice", "costUnit", "listCost", "apiUsage", "packageName", "packageId", "billingStatus", "apiKey8"] as const;

export function exportRows(rows: any[]): Array<Record<string, string | number>> {
  return rows.map((r) => ({
    billingDate: String(r.billingDate || ""),
    modelCode: String(r.modelCode || ""),
    tokenType: String(r.tokenType || ""),
    usageCount: Number(r.usageCount) || 0,
    usageUnit: String(r.usageUnit || ""),
    costPrice: Number(r.costPrice) || 0,
    costUnit: String(r.costUnit || ""),
    listCost: Number(rowListCost(r).toFixed(6)),
    apiUsage: Number(r.apiUsage) || 0,
    packageName: String(r.packageName ?? ""),
    packageId: String(r.packageId ?? ""),
    billingStatus: String(r.billingStatus ?? ""),
    apiKey8: String(r.apiKey || "").slice(0, 8),
  }));
}

function toCsv(rows: Array<Record<string, string | number>>): string {
  const esc = (v: string | number) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [EXPORT_FIELDS.join(","), ...rows.map((r) => EXPORT_FIELDS.map((f) => esc(r[f])).join(","))].join("\n") + "\n";
}

async function getExport() {
  const fmt = args.includes("--jsonl") ? "jsonl" : "csv";
  const pi = args.indexOf("--period");
  const sinceIdx = args.indexOf("--since");
  const since = sinceIdx > -1 && /^\d{4}-\d{2}$/.test(args[sinceIdx + 1] || "") ? args[sinceIdx + 1] : BENEFITS_SCAN_START;
  let rows: any[];
  if (pi > -1 && /^\d{4}-\d{2}$/.test(args[pi + 1] || "")) {
    rows = DEMO ? demoRowsScaled(args[pi + 1], 1) : await collectBill(await (async () => {
      const { raw: resetsRaw } = await apiFetch(RESETS_URL);
      const id = extractCustomerId(resetsRaw);
      if (id == null) { console.error("Could not discover customerId."); process.exit(1); }
      return id;
    })(), args[pi + 1]);
  } else {
    rows = [...(await gatherBenefits(since)).rowsByMonth.values()].flat();
  }
  const norm = exportRows(rows);
  const body = fmt === "csv" ? toCsv(norm) : norm.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const oi = args.indexOf("--out");
  if (oi > -1 && args[oi + 1]) {
    writeFileSync(args[oi + 1], body);
    console.log(`wrote ${norm.length} rows → ${args[oi + 1]} (${fmt})`);
    return;
  }
  process.stdout.write(body);
}

export function etaHours(pctUsed: number, hoursInto: number, windowHours: number): number | null {
  const p = Math.min(100, Math.max(0, Number(pctUsed) || 0));
  if (p >= 100) return 0;
  if (p <= 0) return null;
  const into = Math.min(windowHours, Math.max(0.25, Number(hoursInto) || 0));
  return (100 - p) / (p / into);
}

export function runwayDetails(quota: any, resets: any, now = Date.now()): Array<{ name: string; used: string; detail: string; risk: "ok" | "warn" }> {
  const wins = quotaWindows(quota?.data?.limits);
  const rd = resets?.data || {};
  const out: Array<{ name: string; used: string; detail: string; risk: "ok" | "warn" }> = [];
  const leftTxt = (w: QuotaWindow): string =>
    w.remaining != null ? ` · ${n0(w.remaining)} ${unitNoun(w)} left` : "";
  const resetTxt = (w: QuotaWindow): string => (w.nextResetTime ? ` · resets ${rel(w.nextResetTime)}` : "");

  const f5 = wins.find((w) => w.id === "5h");
  if (f5) {
    const pct = f5.percentage;
    const leftH = f5.nextResetTime ? Math.max(0, (f5.nextResetTime - now) / 3_600_000) : null;
    const last = rd.lastFiveHourResetTime ? parseZ8(rd.lastFiveHourResetTime).getTime() : null;
    const into = leftH != null
      ? Math.min(5, Math.max(0.25, 5 - leftH))
      : last ? Math.min(5, Math.max(0.25, (now - last) / 3_600_000)) : 2.5;
    const eta = etaHours(pct, into, 5);
    const etaTxt = eta == null ? "no burn detected"
      : eta <= 0.02 ? "exhausted — waiting on reset"
      : leftH != null && eta >= leftH ? "lasts the window"
      : `100% in ~${eta.toFixed(1)}h at this pace`;
    out.push({
      name: "5h window", used: `${pct}%`,
      detail: `${etaTxt}${leftTxt(f5)}${resetTxt(f5)}`,
      risk: eta != null && eta <= 1 && (leftH == null || eta < leftH) ? "warn" : "ok",
    });
  }

  const wk = wins.find((w) => w.id === "weekly");
  if (wk) {
    const pct = wk.percentage;
    const last = rd.lastWeekResetTime ? parseZ8(rd.lastWeekResetTime).getTime() : null;
    const daysLeft = wk.nextResetTime != null ? Math.max(0, (wk.nextResetTime - now) / 86_400_000) : null;
    const daysInto = last ? Math.min(7, Math.max(0.5, (now - last) / 86_400_000))
      : daysLeft != null ? Math.min(7, Math.max(0.5, 7 - daysLeft)) : 3.5;
    const daily = pct / daysInto;
    const dte = daily > 0 ? (100 - pct) / daily : null;
    const verdict = dte == null ? "no burn detected"
      : daysLeft == null ? `exhausts in ~${dte.toFixed(1)}d at this pace`
      : dte < daysLeft ? `exhausts in ~${dte.toFixed(1)}d (${(daysLeft - dte).toFixed(1)}d dry)` : "lasts the cycle";
    out.push({
      name: "weekly quota", used: `${pct}%`,
      detail: `${verdict}${leftTxt(wk)}${resetTxt(wk)}`,
      risk: dte != null && daysLeft != null && dte < daysLeft ? "warn" : "ok",
    });
  }

  const tools = wins.find((w) => w.id === "monthly-tools");
  if (tools) {
    const total = tools.total ?? 0, used = tools.used ?? 0;
    const daysLeft = tools.nextResetTime != null ? Math.max(0, (tools.nextResetTime - now) / 86_400_000) : 30;
    const projected = Math.round((used / Math.max(1, 30 - daysLeft)) * 30);
    out.push({
      name: "monthly tools", used: `${n0(used)}/${n0(total)}`,
      detail: daysLeft > 0 ? `pace ~${n0(projected)}/${n0(total)} by reset (${daysLeft.toFixed(0)}d left)` : "reset due",
      risk: total > 0 && projected >= total ? "warn" : "ok",
    });
  }
  return out;
}

async function getRunway() {
  const quota = DEMO ? demoQuota() : await api(`${BASE}/quota/limit`);
  const resets = DEMO ? demoResets() : await api(RESETS_URL);
  const details = runwayDetails(quota, resets);
  if (jsonOut) { console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), runway: details }, null, 2)); return; }
  console.log(bold("RUNWAY") + dim("  (burn-rate projections)"));
  for (const r of details) console.log(`  ${r.name.padEnd(15)} ${r.used.padStart(7)}  ${r.detail}${r.risk === "warn" ? "  ⚠" : ""}`);
}

async function getCompare() {
  const k2i = args.indexOf("--key2-env");
  const env2 = k2i > -1 && args[k2i + 1] ? args[k2i + 1] : "ZAI_API_KEY_2";
  const key2 = process.env[env2];
  if (!key2 && !DEMO) { console.error(`No ${env2} in env — nothing to compare against (pass --key2-env NAME).`); process.exit(1); }
  const saved = ACTIVE_KEY;
  const parts: Array<{ label: string; customerId: string | null; sum: BenefitsSummary }> = [];
  for (const [label, k] of [["key 1", saved] as const, [env2, key2] as const]) {
    if (k) ACTIVE_KEY = k;
    const g = await gatherBenefits(BENEFITS_SCAN_START);
    parts.push({ label, customerId: g.customerId, sum: benefitsSummary(g.perMonth) });
  }
  ACTIVE_KEY = saved;
  if (jsonOut) { console.log(JSON.stringify({ fetchedAt: new Date().toISOString(), parts }, null, 2)); return; }
  console.log(bold("COMPARE") + dim(`  (lifetime benefits · since ${BENEFITS_SCAN_START})`));
  for (const part of parts) {
    console.log(`  ${part.label.padEnd(14)} ${String(part.customerId ?? "?").padEnd(20)} list ${money(part.sum.listSpend).padStart(9)} · paid ${money(part.sum.cashPaid + part.sum.creditPaid + part.sum.giftCovered).padStart(7)} · ${part.sum.months} months · ${humanTokens(part.sum.tokens)} tokens`);
  }
  if (parts.length === 2) {
    const [a, b] = parts;
    console.log(dim(`  Δ list value  ${money(a.sum.listSpend)} vs ${money(b.sum.listSpend)} → ${a.sum.listSpend >= b.sum.listSpend ? "key 1" : env2} heavier by ${money(Math.abs(a.sum.listSpend - b.sum.listSpend))}`));
  }
}

export function renderMarkdownDigest(kind: Kind, sp: { curFrom: string; curTo: string; prevFrom: string; prevTo: string }, cur: PeriodStats, prev: PeriodStats | null, tips: Tip[], ai: string | null): string {
  const d = (a: number, b: number) => (b ? `${a >= b ? "+" : ""}${Math.round((a / b - 1) * 100)}%` : "—");
  const title = kind === "week"
    ? `Last week (${dayLabel(sp.curFrom)} → ${dayLabel(sp.curTo)}) vs prior (${dayLabel(sp.prevFrom)} → ${dayLabel(sp.prevTo)})`
    : `Month to date (${dayLabel(sp.curFrom)} → ${dayLabel(sp.curTo)}) vs same span last month`;
  const rows = [
    ["tokens", humanTokens(prev?.tokens ?? 0), humanTokens(cur.tokens), d(cur.tokens, prev?.tokens ?? 0)],
    ["calls", (prev?.calls ?? 0).toLocaleString("en-US"), cur.calls.toLocaleString("en-US"), d(cur.calls, prev?.calls ?? 0)],
    ["cache share", pctS(prev?.cacheShare ?? 0), pctS(cur.cacheShare), `${Math.round((cur.cacheShare - (prev?.cacheShare ?? 0)) * 100)} pts`],
    ["output share", pctS(prev?.outputShare ?? 0), pctS(cur.outputShare), `${Math.round((cur.outputShare - (prev?.outputShare ?? 0)) * 100)} pts`],
    ["list value", money(prev?.listSpend ?? 0), money(cur.listSpend), d(cur.listSpend, prev?.listSpend ?? 0)],
    ["active days", prev ? `${prev.days}/${prev.spanDays}` : "—", `${cur.days}/${cur.spanDays}`, ""],
  ].map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`).join("\n");
  const tipLines = (ai ? ai.split("\n") : tips.map((t) => t.text)).map((l) => `- ${l}`).join("\n");
  return `### GLM usage review — ${title}\n\n| metric | prior | current | Δ |\n| --- | --- | --- | --- |\n${rows}\n\n**${ai ? "AI coach" : "Tips"}**\n\n${tipLines}\n`;
}

export function printHelp(): void {
  console.log(`zai-usage ${VERSION} — Z.ai GLM Coding Plan usage CLI

Usage: zai-usage [mode] [flags]

Modes:
  (default)            quota: 5-hour bar, all credit/token windows, credits-pack balance
  summary              model usage matrix + quota + credits packs + reset packs
  usage [YYYY-MM-DD]   hour-by-hour model usage (default: today, UTC+8)
  usage --from "..." --to "..."   arbitrary range (max 31 days)
  check                agent gate: exit 0 if quota left >= --min%, 1 if low, 2 if error
  bill [YYYY-MM]       daily platform billing (platform-charge-zai/bill/day) for a month:
                       list vs actually-billed vs plan-covered, tokens by type, cache
                       savings, blended $/1M tokens, per-day bars, per-model table, MoM
  codingplan-benefits  lifetime plan value at a glance: scans all billing months,
                       prints list value used vs what you paid, plan-covered %,
                       cache savings, biggest month (alias: benefits; --since YYYY-MM)
  week                 last 7 days vs prior 7 — deltas, behavioral metrics, tips
  month                month-to-date vs same span last month — deltas + tips
  prices               learned list-price table (model × token type, from your ledger)
  estimate             pre-flight cost: --in N --cache N --out N --time N --model M
  runway               burn-rate projections: when 5h / weekly / tool quotas run dry
  credits              Credits Packs (alias: packs): balance, active/history orders, prices
  export               normalized ledger: --csv (default) | --jsonl, --out FILE
  compare              lifetime benefits across two keys (--key2-env NAME)
  keys                 which env vars hold a key, their fingerprints, and live verdicts

Flags:
  --json               machine-readable output (any mode)
  --demo               synthetic fixtures, no API key needed (any mode)
  --no-ai              week/month: rule-based tips instead of the default AI coach
  --markdown           week/month: paste-ready markdown digest instead of text
  --key-env NAME       read the API key from env NAME (profiles/multi-account)
  --since YYYY-MM      benefits/export scan start (default 2025-01)
  --period YYYY-MM     export: single month instead of full history
  --color              force ANSI color even when piped
  --tz <IANA zone>     display timezone (default: system local, or TZ env)
  --window <name>      check window: 5h | weekly | monthly-tools (default: 5h)
  --min <pct>          check threshold, percent left required (default: 10)
  --team               Team plan: reset cards use targetType=TEAM
  --target <PERSONAL|TEAM>  explicit reset-card target type
  update               self-update from the latest GitHub release (alias: --update)
  --update --check     report only; --update --json prints {current, latest, updateAvailable}
  --no-update          skip the start-up update check (also ZAI_USAGE_NO_UPDATE=1)
  --version            print version
  --help               this text

Endpoints: api/monitor/usage, api/biz/customer-package-reset, api/biz/boosterPack,
           api/platform-charge-zai/bill/day.
Plan shapes: legacy token windows (V1/V2) and credit windows (V3) both supported.
Key: GLM_API_KEY (or ZAI_API_KEY / Z_AI_API_KEY) environment variable.
API protocol times are UTC+8; display times follow --tz / TZ.
Repo: https://github.com/LogicIncZo/zai-usage`);
}

export const CHECK_WINDOWS: Record<string, string> = { "5h": "5h", "monthly-tools": "monthly-tools", "weekly": "weekly" };

export function checkDecision(limits: any[], window: string, minPctLeft: number) {
  const win = quotaWindows(limits).find((w) => w.id === (CHECK_WINDOWS[window] ?? "5h"));
  if (!win) return {
    ok: false, missing: true, window, left: 0, used: 0, kind: "tokens" as QuotaKind,
    remaining: undefined as number | undefined, callsLeft: undefined as number | undefined,
    nextResetTime: undefined as number | undefined,
  };
  const left = Math.max(0, 100 - win.percentage);
  return {
    ok: left >= minPctLeft, missing: false, window: win.id, left, used: win.percentage,
    kind: win.kind, remaining: win.remaining ?? undefined,
    callsLeft: win.kind === "calls" ? win.remaining ?? undefined : undefined,
    nextResetTime: win.nextResetTime ?? undefined,
  };
}

// `keys`: which env vars hold a key, what each fingerprint is, and whether the
// API accepts it. This is the answer to "I pasted a Coding Plan key — why 1000?"
async function probeKey(key: string): Promise<{ verdict: string; plan?: string }> {
  try {
    const res = await fetch(`${BASE}/quota/limit`, { headers: { Authorization: `Bearer ${key}` } });
    const body: any = await res.json().catch(() => null);
    const code = Number(body?.code);
    if (body?.success) return { verdict: "ok", plan: planLabel(body.data) };
    if (code === 500) return { verdict: "no plan on this key" };
    if (code === 401 || code === 403 || code === 1000 || res.status === 401 || res.status === 403) return { verdict: "rejected" };
    return { verdict: `error ${code || res.status}` };
  } catch (e: any) {
    return { verdict: `network: ${e?.message || e}` };
  }
}

async function runKeys(): Promise<number> {
  const explicit = (() => { const i = args.indexOf("--key-env"); return i > -1 ? args[i + 1] : null; })();
  const cands = keyCandidates();
  if (!cands.length) {
    console.log("No key in env. Set GLM_API_KEY (Settings > Advanced), then open a new shell.");
    return 1;
  }
  console.log(bold(`KEYS  (${cands.length} in env · probed against api/monitor/usage/quota/limit)`));
  let best = "";
  for (const c of cands) {
    const { verdict, plan } = await probeKey(c.key);
    const active = c.key === ACTIVE_KEY ? " *" : "";
    const note = plan ? `${verdict} · plan ${plan}` : verdict;
    console.log(`  ${c.name.padEnd(14)} ${keyFingerprint(c.key)}  ${verdict === "ok" ? `\x1b[32m${note}\x1b[0m` : note}${active}`);
    if (verdict === "ok" && !best) best = c.name;
  }
  if (explicit) console.log(dim(`  --key-env ${explicit} wins over all of the above.`));
  if (!best) {
    console.log(dim("\n  No accepted key. Keys live in Settings > Advanced; a terminal opened before the"));
    console.log(dim("  key changed keeps the old value — open a new shell or run `exec zsh`."));
    return 1;
  }
  console.log(dim(`\n  zai-usage uses ${best}${ACTIVE_SOURCE && ACTIVE_SOURCE !== best ? ` (active: ${ACTIVE_SOURCE})` : ""}.`));
  return 0;
}

async function runCheck() {
  const winIdx = args.indexOf("--window");
  const window = winIdx > -1 ? args[winIdx + 1] : "5h";
  const minIdx = args.indexOf("--min");
  const min = minIdx > -1 ? Number(args[minIdx + 1]) : 10;
  let body: any;
  if (DEMO) body = demoQuota();
  else {
    const r = await apiFetch(`${BASE}/quota/limit`);
    body = r.body;
    if (!body?.success) process.exit(2);
  }
  const d = checkDecision(body.data.limits || [], window, Number.isFinite(min) ? min : 10);
  const unit = d.kind === "credits" ? "credits" : d.kind === "calls" ? "calls" : "tokens";
  if (jsonOut) {
    console.log(JSON.stringify({
      ok: d.ok, missing: d.missing, window: d.window, used: d.used, left: d.left,
      kind: d.kind, remaining: d.remaining ?? null, callsLeft: d.callsLeft ?? null,
      resetsInMin: d.nextResetTime ? Math.round((d.nextResetTime - Date.now()) / 60_000) : null,
    }, null, 2));
  } else if (d.missing) {
    console.log(`UNKNOWN ${d.window}: window not reported by API`);
  } else {
    const detail = d.kind === "calls"
      ? `${d.remaining ?? "?"} calls left`
      : d.nextResetTime != null ? `resets ${resetAt(d.nextResetTime)}` : "no reset reported";
    const leftTxt = d.kind === "calls" || d.remaining == null ? "" : ` · ${n0(d.remaining)} ${unit} left`;
    console.log(`${d.ok ? "OK" : "LOW"} ${d.window}: ${d.left}% left${leftTxt} (${detail})`);
  }
  if (d.missing) process.exit(2);
  process.exit(d.ok ? 0 : 1);
}

// ---- self-update ----------------------------------------------------------
// On start: read a cached "latest release" (12 h TTL). On a TTY, refresh it in
// the foreground with a short timeout. Never fetch in --json/agent runs, so
// stdout stays clean and piped runs pay no latency.
export interface UpdateCheck { checkedAt: number; version: string; url: string }

export function parseSemver(v: string): number[] | null {
  const m = String(v).trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemver(latest), b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function updateCheckFresh(checkedAt: number, now = Date.now()): boolean {
  return Number.isFinite(checkedAt) && now - checkedAt < UPDATE_TTL_MS && checkedAt <= now + 60_000;
}

export function extractSourceVersion(src: string): string | null {
  const m = src.match(/export const VERSION = "([0-9]+\.[0-9]+\.[0-9]+)"/);
  return m ? m[1] : null;
}

export function updateNotice(c: UpdateCheck | null, current: string): string | null {
  if (!c || !isNewerVersion(c.version, current)) return null;
  return `↑ zai-usage ${c.version} is available (you have ${current}) — run: zai-usage --update`;
}

export function updateCachePath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CACHE_HOME || (env.HOME ? join(env.HOME, ".cache") : "/tmp");
  return join(base, "zai-usage", "update.json");
}

function readUpdateCache(): UpdateCheck | null {
  try {
    const d = JSON.parse(readFileSync(updateCachePath(), "utf8"));
    if (typeof d?.checkedAt === "number" && typeof d?.version === "string" && typeof d?.url === "string") return d;
  } catch { /* no cache */ }
  return null;
}

function writeUpdateCache(c: UpdateCheck): void {
  try {
    const f = updateCachePath();
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(c) + "\n");
  } catch { /* cache is best-effort */ }
}

async function fetchLatestRelease(): Promise<UpdateCheck | null> {
  if (process.env.ZAI_USAGE_LATEST_VERSION && parseSemver(process.env.ZAI_USAGE_LATEST_VERSION)) {
    const v = process.env.ZAI_USAGE_LATEST_VERSION.replace(/^v/i, "");
    const url = process.env.ZAI_USAGE_UPDATE_URL || `https://raw.githubusercontent.com/${REPO}/v${v}/zai-usage.ts`;
    return { checkedAt: Date.now(), version: v, url };
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { "User-Agent": "zai-usage", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const j: any = await res.json();
    const tag = String(j?.tag_name || "");
    const version = tag.replace(/^v/i, "");
    if (!parseSemver(version)) return null;
    return {
      checkedAt: Date.now(),
      version,
      url: `https://raw.githubusercontent.com/${REPO}/${tag}/zai-usage.ts`,
    };
  } catch { return null; }
}

async function checkForUpdate(): Promise<UpdateCheck | null> {
  const cached = readUpdateCache();
  if (cached && updateCheckFresh(cached.checkedAt)) return cached;
  const fresh = await fetchLatestRelease();
  // Never persist a version injected for tests/CI: it would poison the real cache.
  if (fresh && !process.env.ZAI_USAGE_LATEST_VERSION) writeUpdateCache(fresh);
  return fresh;
}

function currentScriptPath(): string {
  try { return realpathSync(import.meta.path || process.argv[1] || ""); }
  catch { return import.meta.path || process.argv[1] || ""; }
}

function insideGitCheckout(file: string): boolean {
  let dir = dirname(file);
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, ".git"))) return true;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return false;
}

async function applyUpdate(latest: UpdateCheck, timeoutMs: number): Promise<{ ok: boolean; error?: string; target?: string }> {
  const target = currentScriptPath();
  if (!target || !existsSync(target)) return { ok: false, error: "cannot locate the running script" };
  if (insideGitCheckout(target)) {
    return { ok: false, error: `this copy lives in a git checkout (${target}) — update with: git pull` };
  }
  if (/[\\/]node_modules[\\/]/.test(target)) {
    return { ok: false, error: "installed via npm/bun — update with: npm i -g zai-usage@latest" };
  }
  try {
    const res = await fetch(latest.url, {
      headers: { "User-Agent": `zai-usage/${VERSION}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const src = await res.text();
    const got = extractSourceVersion(src);
    if (!got || got !== latest.version) {
      throw new Error(`downloaded file is not zai-usage ${latest.version} (found ${got ?? "no version"})`);
    }
    if (!isNewerVersion(got, VERSION)) throw new Error(`refusing to install ${got} over ${VERSION}`);
    const tmp = `${target}.new-${process.pid}`;
    writeFileSync(tmp, src);
    chmodSync(tmp, 0o755);
    renameSync(tmp, target);
    return { ok: true, target };
  } catch (e: any) {
    try { rmSync(`${target}.new-${process.pid}`, { force: true }); } catch { /* ignore */ }
    return { ok: false, error: e?.message || String(e) };
  }
}

// `--update` applies the latest GitHub release over the running script.
// `--update --check` only reports. No API key required.
async function runUpdate(checkOnly: boolean): Promise<number> {
  const latest = await fetchLatestRelease();
  if (!latest) {
    console.error("Update check failed: could not read the latest release from GitHub.");
    return 1;
  }
  writeUpdateCache(latest);
  if (jsonOut) {
    console.log(JSON.stringify({ current: VERSION, latest: latest.version, updateAvailable: isNewerVersion(latest.version, VERSION) }, null, 2));
    return 0;
  }
  if (!isNewerVersion(latest.version, VERSION)) {
    console.log(`zai-usage ${VERSION} is up to date (latest release: ${latest.version}).`);
    return 0;
  }
  console.log(`Update available: ${VERSION} → ${latest.version}`);
  if (checkOnly) return 0;

  const r = await applyUpdate(latest, 15_000);
  if (!r.ok) {
    console.error(`Update failed: ${r.error}`);
    return 1;
  }
  console.log(`Updated ${r.target} → ${latest.version}. The next run uses it.`);
  return 0;
}

// Start-up self-update: a cached check (12 h) or one 2 s fetch, then install in
// place when the running file is a standalone install. Non-TTY runs only get a
// one-line notice so agent stdout stays clean and nothing rewrites mid-pipeline.
async function maybeSelfUpdate(): Promise<void> {
  if (NO_UPDATE_CHECK || DEMO || jsonOut || EXPLICIT_OPTS) return;
  if (process.env.CI) return; // never rewrite the binary under CI
  // A git checkout is the developer's copy: `git pull` is the update path, and
  // nagging there is pure noise. npm/bun installs get the notice (not applied).
  if (insideGitCheckout(currentScriptPath())) return;
  const cached = readUpdateCache();
  let info = cached && updateCheckFresh(cached.checkedAt) ? cached : null;
  if (!info) {
    // Only a human-facing run pays the network cost; piped/agent runs stay fast.
    if (!process.stdout.isTTY) return;
    info = await checkForUpdate().catch(() => null);
  }
  if (!info) return;
  const notice = updateNotice(info, VERSION);
  if (!notice) return;
  if (!process.stdout.isTTY) { console.error(dim(notice)); return; }
  const r = await applyUpdate(info, UPDATE_TIMEOUT_MS);
  if (r.ok) console.error(dim(`↑ updated ${VERSION} → ${info.version} (${r.target}); next run uses it`));
  else console.error(dim(`${notice}${r.error ? `\n  ${r.error}` : ""}`));
}

export async function main() {
  if (args.includes("--help") || args.includes("-h")) { printHelp(); return; }
  if (args.includes("--version") || args.includes("-v")) { console.log(VERSION); return; }
  if (args.includes("--update") || args[0] === "update") {
    process.exit(await runUpdate(args.includes("--check")));
  }
  await maybeSelfUpdate();
  await ensureWorkingKey();
  if (!ACTIVE_KEY && !DEMO) {
    console.error("No API key found. Set GLM_API_KEY (Settings > Advanced), or use --demo for a keyless tour.");
    process.exit(1);
  }
  if (args[0] === "summary" || args.includes("--summary")) {
    await getSummary();
  } else if (args[0] === "usage" || args.includes("--usage")) {
    await getModelUsage();
  } else if (args[0] === "bill") {
    await getBill();
  } else if (args[0] === "codingplan-benefits" || args[0] === "benefits") {
    await getBenefits();
  } else if (args[0] === "week" || args[0] === "month") {
    await getInsights(args[0] as Kind);
  } else if (args[0] === "prices") {
    await getPrices();
  } else if (args[0] === "estimate") {
    await getEstimate();
  } else if (args[0] === "runway") {
    await getRunway();
  } else if (args[0] === "credits" || args[0] === "packs") {
    await getCredits();
  } else if (args[0] === "export") {
    await getExport();
  } else if (args[0] === "compare") {
    await getCompare();
  } else if (args[0] === "keys") {
    process.exit(await runKeys());
  } else if (args[0] === "check") {
    await runCheck();
  } else {
    await getQuota();
  }
}

if (import.meta.main) {
  await main();
}
