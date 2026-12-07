# What is building — one judged read across every contract (design, 2026-12-07)

**Status: written for Roy's go — not built.**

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
  names what went live and what stays proposed (runUpdate `notes`), its spend booked on the run (`spent`). OPEN: MAX_LIVE
  (10 live themes; 8 live on dev today) — past it a found theme stays proposed.

## 5. Build order

1. Companies' weekly scores kept (§3).
2. building.js: the five readers, the judgement call and its check; the flag written with the others.
3. The finder weekly and live (§4).
4. Tests; a dev pass on the real series; the flags shown where they are.
