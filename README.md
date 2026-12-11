# zai-usage

[![npm](https://img.shields.io/npm/v/zai-usage)](https://www.npmjs.com/package/zai-usage)
[![Release](https://img.shields.io/github/v/release/LogicIncZo/zai-usage)](https://github.com/LogicIncZo/zai-usage/releases)
[![tests](https://github.com/LogicIncZo/zai-usage/actions/workflows/test.yml/badge.svg)](https://github.com/LogicIncZo/zai-usage/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Bun](https://img.shields.io/badge/runtime-bun-f472b6?logo=bun)
![deps](https://img.shields.io/badge/dependencies-zero-brightgreen)

Terminal CLI for the Z.ai GLM Coding Plan: V3 credit windows, rolling-window model usage, reset cards and Credits Pack inventory — in one colored ASCII view.

![zai-usage terminal screenshot](docs/screenshot.png)

Single-file Bun/TypeScript, zero dependencies. Talks to six undocumented Z.ai endpoints — monitor usage, reset cards, Credits Packs, and the platform billing API — with your GLM Coding Plan API key.

## Install

```bash
# npm / bun
bunx zai-usage            # run without installing
npm i -g zai-usage       # or install globally

# curl one-liner
curl -fsSL https://raw.githubusercontent.com/LogicIncZo/zai-usage/main/install.sh | bash
```

The installer drops the script into `~/.local/bin/zai-usage` and adds that to `PATH` in `~/.bashrc` if missing. Requires [bun](https://bun.sh) and `ZAI_API_KEY` (or `Z_AI_API_KEY` / `GLM_API_KEY`) in your environment.

No plan yet? Subscribe to the GLM Coding Plan via [my referral link](https://z.ai/subscribe?ic=5CA0GFZ4CO) — starts at $18/month.

Manual install — grab the single file yourself:

```bash
curl -fsSL -o ~/.local/bin/zai-usage https://raw.githubusercontent.com/LogicIncZo/zai-usage/main/zai-usage.ts
chmod +x ~/.local/bin/zai-usage
```

Docs site: **https://logicinczo.github.io/zai-usage/** (overview + full guide — every mode with flags and sample output).

## Usage

```text
Z.AI GLM Coding Plan — PRO · V3 credits · as of 12 Sept, 09:17 UTC
5-HOUR CREDITS [#########-----------]  47% · 5,640/12,000 credits used · resets Sat, 12 Sept, 11:30 UTC (in 2h 13m) · off-peak (½ credit rate)

MODEL USAGE  (5h quota window · rolling windows · current month · UTC+8 · tokens with % share)
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| model         |     5h Quota |        Hour |    Day (24h) |    Week (7d) |  Month (30d) | Current month |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| GLM-5.3-Flash | 199.50M  78% | 50.50M  78% |   1.52B  78% |  10.56B  78% |  45.11B  78% |   18.65B  78% |
| GLM-5-Turbo   |  29.90M  12% |  7.56M  12% | 227.01M  12% |   1.58B  12% |   6.75B  12% |    2.79B  12% |
| GLM-5.3       |  20.36M   8% |  5.15M   8% | 154.77M   8% |   1.08B   8% |   4.60B   8% |    1.90B   8% |
| GLM-5.2       |   5.43M   2% |  1.37M   2% |  41.26M   2% | 287.28M   2% |   1.23B   2% |  507.40M   2% |
| GLM-4.7       |  814.0K   0% | 206.0K   0% |   6.19M   0% |  43.10M   0% | 184.08M   0% |   76.10M   0% |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| TOTAL tokens  |      256.00M |      64.79M |        1.95B |       13.55B |       57.87B |        23.93B |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| TOTAL calls   |           95 |          33 |          889 |        4,801 |       32,040 |        10,419 |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+

QUOTA
  5-hour credits          47% (5,640/12,000 credits, 6,360 left) · resets Sat, 12 Sept, 11:30 UTC (in 2h 13m)
  weekly credits          31% (18,600/60,000 credits, 41,400 left) · resets Wed, 16 Sept, 20:17 UTC (in 4d 11h)
  Monthly MCP calls       38% (38/100 calls, 62 left) · resets Tue, 29 Sept, 03:44 UTC (in 16d 18h)

CREDITS PACKS  (boosterPack · PERSONAL)
  8,400 credits left (14%) · 1 pack · nearest expiry 11 Oct, 09:17 UTC (in 29d 0h)
  buy: 10.0K $59 · 30.0K $169 · 70.0K $369

RESET PACKS  (customer-package-reset · PERSONAL)
  5-hour resets:  3 available · nearest expiry 07 Nov, 15:59 UTC (in 56d 6h) · 1 used/expired
  weekly resets:  2 available · nearest expiry 07 Nov, 15:59 UTC (in 56d 6h)
  last 5h auto-reset: 10 Sept, 22:02 UTC (1d 11h ago)
```

A **V3 (credit-based) plan** renders credits instead of tokens: `5-hour credits` and
`weekly credits`, each with used/total/left and its reset time. Legacy V1/V2 plans
keep their `TOKENS_LIMIT` wording — the CLI reads the row type, not the plan name.

### `credits` — Credits Packs (v0.9.0)

Credits Packs are Z.ai's top-up product (`boosterPack`): extra credits that
activate automatically once plan credits run out, personal plans only, max 3
touches per calendar month, 2-month validity.

```bash
zai-usage credits          # balance, active + expired packs, purchasable sizes
zai-usage packs --json     # alias, machine-readable
```

```text
CREDITS PACKS  (boosterPack · PERSONAL)
  8,400 credits left (14%) · 1 pack · nearest expiry 11 Oct, 09:17 UTC (in 29d 0h)

ACTIVE PACKS
+------------------+---------------+--------+-------------------+
| pack             |    used/total | status | expiry            |
+------------------+---------------+--------+-------------------+
| 30k credits pack | 21,600/30,000 | in use | 11 Oct, 09:17 UTC |
+------------------+---------------+--------+-------------------+

HISTORY
+------------------+---------------+---------+-------------------+
| pack             |    used/total | status  | expiry            |
+------------------+---------------+---------+-------------------+
| 10k credits pack | 10,000/10,000 | expired | 11 Aug, 01:00 UTC |
+------------------+---------------+---------+-------------------+

BUY  (max 3 per calendar month · personal plans only)
    10.0K credits    $59  valid 2 months
    30.0K credits   $169  valid 2 months
    70.0K credits   $369  valid 2 months
```

### Billing (list-price insights)

`bill` reads the platform billing API — the same day-level ledger behind the Z.ai
console's billing page — and turns it into spend insights. `customerId` is
auto-discovered from the reset-pack endpoint.

```text
BILL 2026-09  (platform-charge-zai/bill/day · 148 rows · 21 days · UTC+8 billing days)
  List-price spend   $227.10  (pay-as-you-go list value of this usage)
  Actually billed    $0.00  (cash $0.00 · credits $0.00 · gift $0.00)
  Plan-covered       $227.10  (list value absorbed by your coding-plan package)
  Calls 9,603 · Tokens 1.55B  (in 269.61M · cache 1.21B · out 67.56M)
  Cache savings      $267.73  (cached tokens billed 80% below input list)
  Blended list cost  $0.15 per 1M tokens
  Peak day           2026-09-11  ($13.67)
  MoM                +38.9%  ($163.52 across 2026-08)

2026-09-01     $11.45     513 calls    63.49M tokens  ███████████████████████
2026-09-02     $13.44     428 calls    88.03M tokens  ████████████████████████████
...
+---------------+---------+-------+------------+-------+
| model         |  tokens | calls | list spend | share |
+---------------+---------+-------+------------+-------+
| glm-5.3       | 238.85M | 1,764 |    $128.77 |   57% |
| glm-5.3-flash |   1.30B | 7,608 |     $96.99 |   43% |
| glm-5.2       |   6.33M |   223 |      $1.27 |    1% |
| web-reader    |       0 |     8 |      $0.08 |    0% |
+---------------+---------+-------+------------+-------+
```

All amounts are computed from **list (pay-as-you-go) prices** in the ledger — what
the same usage would have cost without the plan — so "plan-covered" shows the value
your subscription absorbs and "cache savings" shows what prompt-cache pricing saves
against input list. (Synthetic `--demo` data above.)

#### `week` / `month` — behavioral review (v0.7.0)

```bash
zai-usage week              # last 7 days vs prior 7 + tips (AI coach, default)
zai-usage month             # month-to-date vs same span last month + tips
zai-usage week --no-ai      # deterministic tips only, no tokens spent
zai-usage week --ai model   # choose the coach model (default glm-5.3-flash)
```

Eight deterministic tip rules (pack expiry, peak-window burn, cache-share drop,
premium-model drift, many-small-turns, single-day concentration, output spike,
month pace) run first; the AI coach then reads the same aggregate metrics plus
the fired tips and writes a 2–3 sentence verdict + up to 3 actions. Aggregate
metrics only are sent — never prompts or code. AI costs ~2K tokens of your
quota (cached input); `--no-ai` stays deterministic and free.

#### `codingplan-benefits` — lifetime plan value at a glance

Scans every billing month (from 2025-01; `--since YYYY-MM` overrides) and prints the
lifetime picture in one short block:

```text
CODING PLAN BENEFITS  (Mar 2026 → Sep 2026 · 7 billed months)
  Used list value    $1,819.52  (pay-as-you-go value of everything you ran)
  Actually paid      $23.96  (cash $0.00 · credits $0.00 · gift $23.96)
  Plan covered       $1,795.56  (99% of list value absorbed by your plan)
  Usage              256,842 calls · 7.62B tokens  (in 1.11B · cache 6.47B · out 40M)
  Cache savings      $3,874.53  · blended $0.24 per 1M tokens (list)
  Biggest month      Aug 2026 ($556.72)  · current month so far $153.36
```

(alias: `benefits`; `--json` returns the full per-month breakdown.)

### Self-update

The script updates itself on start when it is a **standalone install** (a file
literally named `zai-usage`, e.g. the `install.sh` layout). It reads the latest
GitHub release through a 12-hour cache, spends at most 2 seconds on the network,
and atomically replaces itself, printing one line:

```text
↑ updated 0.9.1 → 0.9.2 (/home/you/.local/bin/zai-usage); next run uses it
```

Rules it follows:

- **Never blocks a run.** Offline, rate-limited, or slow GitHub → silently skip.
- **TTY only for the rewrite.** Piped/`--json`/agent runs never fetch and are
  never rewritten mid-pipeline; at most they reuse a cached answer for one line
  on stderr.
- **Git checkouts are silent** — a dev copy updates with `git pull`; the start
  check stays out of the way entirely. `--update` still explains this if asked.
- **npm/bun installs get the notice, not the rewrite** (`npm i -g zai-usage@latest`).
- **Skips** `--demo`, `--help`, `--version`, `--update`, and anything with `CI`
  set (the first four do their own check; CI must never have its install rewritten).

Manual controls:

```bash
zai-usage update              # check + install now (alias: --update)
zai-usage --update --check    # report only (exit 0 even when an update exists)
zai-usage --update --json     # { current, latest, updateAvailable }
zai-usage --no-update         # skip the start-up check for this run
ZAI_USAGE_NO_UPDATE=1         # …or disable it globally for a shell/session
```

Testing hooks: `ZAI_USAGE_LATEST_VERSION` fakes the release version and
`ZAI_USAGE_UPDATE_URL` overrides the download URL (used by the test suite and
useful for pinning an internal mirror).

### Times & timezones

- **API side (fixed):** the Z.ai monitor API interprets request ranges and bucket labels in **Asia/Shanghai (UTC+8)**. The CLI keeps bucket labels in UTC+8 and says so.
- **Display side (yours):** reset times render in your system timezone by default. Override per run with `--tz <IANA zone>` or persistently via the standard `TZ` environment variable. The summary header shows which zone is in effect.

### Example output (synthetic data)

Everything below is generated by `zai-usage summary --demo` — no real account data:

```text
Z.AI GLM Coding Plan — PRO · V3 credits · as of 12 Sept, 09:17 UTC
5-HOUR CREDITS [#########-----------]  47% · 5,640/12,000 credits used · resets Sat, 12 Sept, 11:30 UTC (in 2h 13m) · off-peak (½ credit rate)

MODEL USAGE  (5h quota window · rolling windows · current month · UTC+8 · tokens with % share)
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| model         |     5h Quota |        Hour |    Day (24h) |    Week (7d) |  Month (30d) | Current month |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| GLM-5.3-Flash | 199.50M  78% | 50.50M  78% |   1.52B  78% |  10.56B  78% |  45.11B  78% |   18.65B  78% |
| GLM-5-Turbo   |  29.90M  12% |  7.56M  12% | 227.01M  12% |   1.58B  12% |   6.75B  12% |    2.79B  12% |
| GLM-5.3       |  20.36M   8% |  5.15M   8% | 154.77M   8% |   1.08B   8% |   4.60B   8% |    1.90B   8% |
| GLM-5.2       |   5.43M   2% |  1.37M   2% |  41.26M   2% | 287.28M   2% |   1.23B   2% |  507.40M   2% |
| GLM-4.7       |  814.0K   0% | 206.0K   0% |   6.19M   0% |  43.10M   0% | 184.08M   0% |   76.10M   0% |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| TOTAL tokens  |      256.00M |      64.79M |        1.95B |       13.55B |       57.87B |        23.93B |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+
| TOTAL calls   |           95 |          33 |          889 |        4,801 |       32,040 |        10,419 |
+---------------+--------------+-------------+--------------+--------------+--------------+---------------+

QUOTA
  5-hour credits          47% (5,640/12,000 credits, 6,360 left) · resets Sat, 12 Sept, 11:30 UTC (in 2h 13m)
  weekly credits          31% (18,600/60,000 credits, 41,400 left) · resets Wed, 16 Sept, 20:17 UTC (in 4d 11h)
  Monthly MCP calls       38% (38/100 calls, 62 left) · resets Tue, 29 Sept, 03:44 UTC (in 16d 18h)

CREDITS PACKS  (boosterPack · PERSONAL)
  8,400 credits left (14%) · 1 pack · nearest expiry 11 Oct, 09:17 UTC (in 29d 0h)
  buy: 10.0K $59 · 30.0K $169 · 70.0K $369

RESET PACKS  (customer-package-reset · PERSONAL)
  5-hour resets:  3 available · nearest expiry 07 Nov, 15:59 UTC (in 56d 6h) · 1 used/expired
  weekly resets:  2 available · nearest expiry 07 Nov, 15:59 UTC (in 56d 6h)
  last 5h auto-reset: 10 Sept, 22:02 UTC (1d 11h ago)
```

## Agent-first use cases

Built for machines first: keyless `--help` / `--version`, `--json` in every mode, deterministic exit codes, zero interactive prompts, and a demo mode so an agent can self-verify a fresh install with no credentials.

**`check` exit codes:** `0` = quota OK (left ≥ `--min`%), `1` = low, `2` = error or window not reported.

**1. Gate heavy agent runs on the 5-hour window**

```bash
zai-usage check --min 25 && run-the-expensive-thing
```

**2. Wait for reset instead of failing**

```bash
while ! zai-usage check --min 30; do
  sleep $(( $(zai-usage check --json --window 5h | jq -r .resetsInMin) * 60 ))
done
```

**3. Budget MCP tool calls separately**

`search-prime` / `web-reader` / `zread` calls live in their own monthly window:

```bash
zai-usage check --window monthly-tools --min 20 || use-local-tools
```

**4. Session-start budget brief (Claude Code / OpenCode hooks)**

```json
{ "hooks": { "SessionStart": [{ "command": "zai-usage summary" }] } }
```

The agent sees its own remaining budget before its first tool call.

**5. Keyless self-test for fresh installs**

```bash
zai-usage --demo --json      # full pipeline on synthetic fixtures, no key
zai-usage --help             # discover the surface
```

**6. Snapshots for dashboards and trend logs**

```bash
*/15 * * * * zai-usage summary --json >> ~/zai-usage-log.jsonl
```

Every mode emits one JSON document — trivial to append, chart, or feed to DuckDB.

**7. Nightly billing snapshot for cost dashboards**

```bash
0 23 * * * zai-usage bill --json >> ~/zai-billing-log.jsonl
```

Each ledger row carries the full cost decomposition (list price, cash, credits, gift,
plan deduction) — chart real spend and "what this would cost retail" side by side.

### Tests

```bash
bun test        # 89 unit tests — no API key needed (pure functions + demo fixtures)
```

## What it reports

| Section | Contents |
| --- | --- |
| 5-HOUR QUOTA / CREDITS | 5-hour window percentage with progress bar, used/total/left, reset time, and the peak/off-peak credit rate hint (peak = Mon–Fri 14:00–18:00 UTC+8; off-peak costs 50% credits) |
| MODEL USAGE | Tokens and % share per model across the current 5-hour quota window plus Hour / 24h / 7d / 30d / current-month rolling windows |
| QUOTA | 5-hour + weekly credit windows (V3) or token windows (V1/V2), plus monthly MCP tool-call limits with per-tool detail (search-prime, web-reader, zread) |
| RESET PACKS | Purchased quota-reset cards: available count, nearest expiry, last auto-reset |
| CREDITS PACKS | Top-up credit balance, active/expired packs, nearest expiry, purchasable sizes and monthly limit (personal plans) |
| PRICES | Price table learned from your own ledger (last-seen costPrice per model × token-type) |
| ESTIMATE | Cost a hypothetical workload (--in/--cache/--out, K/M/B suffixes) at learned list prices |
| RUNWAY | Burn-rate projections: 5h credits, weekly credits, monthly tool calls |
| COMPARE | Two accounts side by side (Lite vs Pro) via --key2-env |
| EXPORT | Raw billing ledger as CSV or JSONL (feeds DuckDB) |
| BILL | Day-level billing ledger: list-price spend, actually billed vs plan-covered, input/cache/output token split, prompt-cache savings, blended cost per 1M tokens, peak day, month-over-month, per-day bars + per-model table |

## API endpoints

| Endpoint | Used for |
| --- | --- |
| `GET /api/monitor/usage/quota/limit` | plan level, 5-hour + weekly windows (`CREDIT_LIMIT` on V3, `TOKENS_LIMIT` on V1/V2), monthly tool-call counters |
| `GET /api/monitor/usage/model-usage?startTime=&endTime=` | per-model tokens/calls in a time span (intraday precision — the `5h Quota` column queries `nextResetTime − 5h → now`) |
| `GET /api/biz/customer-package-reset/list?targetType=PERSONAL` | reset-card inventory (`TEAM` for team plans) |
| `GET /api/biz/boosterPack/usage/remaining` | Credits Pack balance: total credits left, pack counts, nearest expiry |
| `GET /api/biz/boosterPack/products` | purchasable Credits Pack sizes, prices, monthly purchase limit |
| `GET /api/biz/boosterPack/orders?tab=ACTIVE\|HISTORY` | Credits Pack purchase history with used/total quota and validity |
| `GET /api/platform-charge-zai/bill/day?customerId=&billingPeriod=YYYY-MM&pageNum=&pageSize=` | day-level billing records; `customerId` auto-discovered from the reset-pack endpoint; paginated (100 rows/page) |

Auth: `Authorization: Bearer <api-key>` — the same key Z.ai issues for the GLM Coding Plan.

## Quirks

- A key exported in your shell's rc (or an old terminal session) **wins over** the one in Zo Settings → Advanced. When auth fails, run `zai-usage keys` — it fingerprints every key in your env (`GLM_API_KEY`, `ZAI_API_KEY`, `Z_AI_API_KEY`) and probes each one live. The CLI also rotates past rejected keys automatically, so one dead variable does not sink the run.

- Request timestamps and bucket labels are **Asia/Shanghai (UTC+8)**, not UTC. Reset times display in your local timezone (`TZ` / `--tz`).
- `model-usage` rejects spans longer than **31 days** — chunk longer ranges yourself.
- Granularity is auto: spans ≤ 48 h return hourly buckets, longer spans daily.
- `granularity` and bucket labels are server-controlled; the CLI infers bucket width from the span.
- The 5-hour window is a rolling quota, not a fixed window; reset cards add manual resets.
- V3 plans (credit-based, since 2026-07-30) report `CREDIT_LIMIT` rows; older plans report `TOKENS_LIMIT`. Both use unit 3 = 5-hour, unit 6 = weekly.
- Off-peak usage costs 50% credits; peak is Mon–Fri 14:00–18:00 UTC+8.
- Keys pasted with quotes, a trailing newline or a `Bearer ` prefix are cleaned before use. If `GLM_API_KEY` is stale but `ZAI_API_KEY` / `Z_AI_API_KEY` holds a working key, the client rotates to it and says which one it used.
- Customer ids are 17-digit numbers above 2^53: they are read from the raw JSON, never through `JSON.parse`, or billing calls silently query the wrong account.
- Bill rows are per **(day, model, token-type)** — INPUT / CACHE / OUTPUT price separately; tool products (web-reader, search) bill per `time` unit.
- The ledger reports list prices; rows covered by a coding-plan package show ~$0 actually billed. `bill` therefore reports list value + how much of it the plan/cache absorbed. Amounts are in the account's billing currency (USD on api.z.ai).

## Get the GLM Coding Plan

🚀 Full support for Claude Code, Cline, and 20+ top coding tools, starting at $18/month. Subscribe via referral link: **[z.ai/subscribe?ic=5CA0GFZ4CO](https://z.ai/subscribe?ic=5CA0GFZ4CO)**

(Yes, that's a referral link — it supports the project.)

## License

MIT
