# What is building — one judged read across every contract (design, 2026-12-07)

**Status: BUILT 2026-12-07 (§6) — not pushed; runs with the next weekly's flags.**

Roy, 2026-12-07: "If a certain industry is on 20 percent for buy, and a week after it's on 30 and a week after it's on 50 —
it's still not a call but something is happening there." And on how to see it: not a fixed rule ("2 weeks up, 1 week down,
and a fourth week bigger up?") — "we have the data — why not judgement that takes into consideration the trend up and the
why and is flexible about what is a rise?" — "on all contracts: sectors, industries, companies, trades, setups" — "shared
mechanism, and fix companies so their trend is identified also".

## 1. Today

- The network's weekly flags (services/situation/flags.js, situation-network-layers.md §8.7): `move` catches a jump of
  MOVE_AT (15 points) in ONE week, called or not; a slow or uneven climb is never flagged.
- Histories kept: the network's rows per run (`situation_industries`: sub-industries, industries, groups, sectors, themes,
  market) — a weekly series; Prometheus's trades and Proteus's setups keep every revision (`superseded`) — a series of
  ratings, targets and odds. A company's score is REPLACED each week (`situation_company_parts.scores`, one week back in
  `scores_prev`) — no series.

## 2. The read (one shared mechanism — services/situation/building.js)

1. **The series, by code, per contract kind** — one reader each, one shape out (`{ kind, id, name, readings: [{ on, ... }],
   why: [...] }`), no threshold, nothing filtered:
   - sector · industry · theme · market — the last five weekly runs' rows: chance to win / lose, near and far; each
     week's carrying branches (the row's `paths`);
   - company — the last five weekly company scores (§3), the same fields, and the branches carrying them;
   - trade (Prometheus) — its last revisions: per horizon the rating, the price target, the scenarios' odds, and each
     revision's trigger and why;
   - setup (Proteus) — its last revisions: per horizon the fill and target-first odds, the entry, stop and targets, each
     revision's trigger.
2. **The judgement, by a model** — one call (inside the weekly flags pass; the network's model — Luna on dev): which of
   them have something BUILDING, up or down — gradual or uneven, small or large, the model's call — and for each: why (the
   stories or reasons behind it, one or several), whether it looks real or noise, and what would confirm or break it. The
   reasons in the data (branches, triggers) are part of the why.
3. **The check, by code** — every number the model cites must be a stored reading, and the direction it claims must be the
   series' own; a claim the data does not hold is dropped and logged.
4. **Out** — a `building` flag per contract beside the other weekly flags (`situation_network_flags`), shown where they are.

**Ready for future contracts** (Roy, 2026-12-07): the readers are a REGISTRY, not a list in the code — each contract kind
registers `{ kind, label, read({ asOf }) → [series] }`, and the judgement, the check and the flag never name a kind. A new
contract (a commodity, a currency, a crypto from the asset registry — services/assets; a portfolio's sleeve; whatever
comes next) is ONE reader registered, returning the shared shape; nothing else changes. The shape carries everything the
judgement needs to stay generic: `readings` (dated, named numbers — each with its own label and unit, so "chance to win",
"price target" and "fill odds" read alike) and `why` (dated reasons). A kind registered with no readings yet (a new one,
a company in its first weeks) is simply not judged that week.

## 3. Companies' history (the fix)

Each weekly company score is KEPT: a row per company per week (`situation_company_scores`: `{ symbol, part, as_of, p_win,
p_lose, far, paths }`), written where the parts' scores are written (companyParts runParts). Small (~150 names × 52 weeks
a year). A company's series reads from the week it starts; the first useful read after a few weeks.

## 4. The theme finder (Roy, 2026-12-07: agreed)

- WEEKLY, not only with the monthly rebuild: after the weekly run, on the week's company flags as leads.
- LIVE AT ONCE, as a user's theme is: a theme it finds goes live (members, scored), and the weekly note names what was
  added, so Roy can drop one.
- BUILT 2026-12-07: watch.js runs the finder before every weekly and rebuild (on the latest week's flags as leads — so the
  run scores what it found), `themes.liveFound` makes each reasonable one live (the user's themeChecks), the run's note
  names what went live and what stays proposed (runUpdate `notes`), its spend booked on the run (`spent`). NO CAPS (Roy, 2026-12-07: "I don't want to limit things while developing — I want to see what the system is capable
  of"): live themes unbounded (LIVE_GUARD 200 stops a runaway), the finder's themes a run unbounded (FINDER_GUARD 25), every
  lead shown (LEADS_MAX 500), users' theme searches a day unbounded — each guard logs an error when it fires.

## 5. Build order

1. Companies' weekly scores kept (§3).
2. building.js: the five readers, the judgement call and its check; the flag written with the others.
3. The finder weekly and live (§4).
4. Tests; a dev pass on the real series; the flags shown where they are.

## 6. Built (2026-12-07)

- **services/situation/building.js** — the registry (`registerReader`; the five of today in `registerDefaults`: `network`
  — sectors, industries at every level, themes, the market, the head's line back a week at a time, never across a build;
  `company`; `trade`; `setup`), the shape (`normalize`: readings with dated, labelled values, each label's `unit` and
  `sense` — +1 higher is up, −1 lower is up, 0 no side), the judgement (prompts/situation_building.md; one call a kind,
  BATCH 60 a call — a departure from "one call", for size; the network's model, Luna on dev), the check (`checkFinding`:
  the direction must be the label's own over the readings, every cite a stored reading as shown), MIN_READINGS 3 (one
  change is a move, not something building).
- **Both directions**: "up" is better for the contract — a chance to win rising or to lose falling, a rating or target
  raised, a setup's target-first chance rising; "down" the reverse.
- **In the weekly flags** (flags.weeklyFlags): `building` flags in the same doc, their own line (the writer never sees
  them), the cost on the doc; shown in the view's "Moving this week" as "Building up · industry" (frontend `flagWord`).
- **Companies' history**: `situation_company_scores` (companyParts.scoreHistoryRows), written each weekly with last week's
  again — the first company series are judged two weeklies from now.
- **The first pass on dev (2026-12-07, a dry run, nothing saved)**: 164 network series (152 with 3 weeks), 153 trades (24
  with 3 revisions), 115 setup horizons (8), 0 companies; 184 judged, 37 building, 3 dropped by the check (setups' odds
  cited wrong) — $0.02 on Luna.
- **Fixed 2026-12-07 (Roy: "yes")**: a horizon is matched by its END DATE (keys and places renumber when a revision adds or
  drops one — 26 of 152 names); a trader reads the Analysis view's written lines in plain words (api/forecast →
  plainWords.plainLines; the admin as they are). A setup that changes SIDE or KIND of plan A (break /
  limit) starts its series again — its wording and price change every revision and do not count (setupSeries; dev: 4 setup
  series with 3 revisions). Trades, the network and companies need no such reset (end dates; never across a build; the
  same parts). **"Moving this week" grouped by kind** (Roy, 2026-12-08; frontend groupFlags): Crisis possible · Upside
  building · Heating up · Building up · Building down · Odds jumped · Early warning · From the companies · Moving, each
  with its count, the first five and "show all" — nothing dropped; within Building, real first, maybe noise last (dimmed).
  **Open (parked by Roy until the rest is done)**: what a trader sees in the Analysis view — its chances,
  its questions, how calls are made.
