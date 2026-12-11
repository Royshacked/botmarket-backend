# The situation network: the rules that hold now (2026-11-26)

One page over the six design docs. Each later doc changed parts of the earlier ones; where two disagree, the row below
says which one holds. When a rule changes, change its row here AND mark the old text where it stands.

Docs: base `situation-network.md` · plan `situation-network-plan.md` · layers `situation-network-layers.md` · outcomes
`situation-network-outcomes.md` · horizons `situation-network-horizons.md` · trees `situation-network-trees.md` · coverage
`situation-network-coverage.md` (BUILT 2026-11-30).
Next: `network-architecture.md` (2026-12-11): one shape for every layer. Step 1 BUILT (the kinds in one registry,
`entities.js`; the four records, `records.js`, which nothing runs on yet). Step 2 BUILT (the model table, `models.js`). Step 3 BUILT beside this network, which does not read it (each industry's and
theme's own state and questions, `groupWeek.js`). No
rule below changed.

## Status

- **Live build:** the TREE build (`treeBuild.js`), and its update rules (weekly Grow, no promotion, no review follow-ups,
  the 4-week guard). The layered build (macro + 11 sectors, separate questions, caps per layer) was DELETED 2026-12-11
  with the `SITUATION_TREES` setting: no run had used it since 2026-11-26.
- **Coverage contract:** BUILT 2026-11-30 (coverage doc), run on dev (a build and two weeklies, coverage §12): every entity (market, sectors as
  new rows, industries, themes) holds a win and a lose path, medium or large, near and far; a contract step after the
  mapping asks for the empty ones; the limits keep a place's only path second.
- **Forward test:** NOT started. It starts on `SITUATION_TEST_START` (horizons §5).
- **Scope:** industries and live themes. The company layer's cheap weekly look, flags and triage are BUILT (layers §8.5,
  steps 1–4, on the schedule with SITUATION_COMPANY=true; dev only), and so are the company PARTS (step 5, 5a–5f) with
  their weekly follow-ups and an earnings question in every open part (layers §8.8, 2026-11-29). Design: (layers §8–§8.3; §8.3, 2026-11-27, holds: a cheap weekly look at every company in code; a COMPANY PART — its own limit, company scores only, up by links and the joined reading — opens for an industry flagged from above by a call or from below, for a theme, or for a single company with a big or surprising event; THEMES are a unit parallel to industries — mapped, scored and called like one, with their own company layer and their own graded series, named by the company scan, a monthly theme finder, or Roy: layers §8.4).

## The rules

| Part | Holds now | Decided in | Replaces |
|---|---|---|---|
| What it is | current state → what-if trees with odds → industries scored over all paths | base §1–6 | — |
| "Priced in" | never asked, never argued | base §1 (Roy 2026-11-23) | — |
| Reading | macro + 11 sectors read SEPARATELY, without questions; joined by code | trees §3 | layers' per-sector question calls |
| Asking | stories written TOGETHER from the joined state; a question placed by what it is about; each start is a decision or a trend, and every trend gets a cause and a rival story, linked | trees §3, §4, §5.1 | promotion (layers §5.1) |
| News | web search: 2 macro, 1 per sector; Federal Register, FMP, defense awards stay; no GNews | trees §9.6 | GNews (base §11.7, layers §4.3, plan §0, §3) |
| Shape | every answer: a follow-up or "ends here" with a reason; no "did not happen" answers; links only between stories | trees §2 | — (dormant answers STAY, Roy 2026-11-26: signposts and waking as in base §3; Grow handles them like any answer, so the limits cut their follow-ups first; a woken one with none is grown by the next weekly Grow) |
| Limits | depth 2; no cap on stories, starts or questions: one guard at 1,300 open questions, logged when it cuts (a branch too unlikely to clear it is not grown); a user's question is never cut | one-source §5b (Roy 2026-12-07) | 35 starts, 130 questions, 12 a story, 8 long starts (trees §5); the caps per layer (layers §4.4, horizons §2) |
| Limits during updates | the same guard at every update; the one worth least drops | trees §6.1 | nothing (a gap until 2026-11-26) |
| Thin sectors | a sector with fewer than 3 live questions of its OWN (`grow.THIN_SECTOR`) is looked at by the weekly's gaps step every week, news or not, and only its own near questions cover its industries (a macro question naming one does not); an odds batch that comes back empty is asked once more (`odds.giveOdds`) (2026-11-30: the 11-27 build lost all 19 IT questions to empty odds and the network kept 1 IT question for days). Kept beside the contract step for now (coverage §3, as built) | this row | gaps for the sectors with news only |
| Odds | the model, 3 runs; a follow-up's odds conditional on its branch | base §11.1, trees §3 | — |
| Links | branch → option between stories; log-odds shift by the source's move since its anchor; spreading ≤ 10 rounds or < 1 point | plan "built differently" §1, layers §5 | — |
| Mapping | direction + small/medium/large + `starts` / `lasts`, 2 runs, from exposure data and past reactions | base §11.3, horizons §3 | — |
| Windows | near 0–6 months, far 6–24; an effect counts once, in the window it starts in | horizons §4 | — |
| Coverage contract | every target (market rows, sector rows, industries, live themes) holds four PLACES — win / lose × near / far — each filled by a live question whose mapped effect on it is MEDIUM or LARGE that way in that window (a sector's only by an effect on the sector row itself); after the mapping (build, weekly, rebuild) `contract.fillContract` asks for the empty ones by group (a sector; the market and themes), the market group first, then the sectors seeing its questions; at most 8 new questions a group a round, two rounds; EVERY place answered — a new question, an EXISTING one (its pair mapped again when the mapping never judged it), or QUIET with a reason (shown, asked again next week); scope: every GICS sub-industry (Roy 2026-11-30); a claim the mapping judges SMALLER is a third state, MAPPED SMALLER, held while its question is live and mapped the same (`coverage.heldSmaller`), not asked again; the run's `stats.coverage` and Roy's card carry it | coverage §2–§4, §7 (Roy 2026-11-30) | gaps judged only on "named in the near window" |
| Sector rows | the 11 sectors as rows `S_10`…`S_60` (their SPDR ETFs, with the ETFs' beta and rate / oil / dollar sensitivities as evidence and their own section in the mapping prompt), mapped directly, scored and called like the market; out of the industry baskets and the company parts; graded as a theme is (vs the industries' average, cash beside); a tile "as a whole" leads each sector on the heat map | coverage §5 (Roy 2026-11-30) | — |
| Themes from users' questions | a group the Forecast mode is asked about and the house does not track is proposed as a theme and goes LIVE with no confirm when reasonable (≥3 listed members, ≥2 dated evidence, ≤ half in one live theme, room under 10), scored into the network at once; ≤3 a day; a dropped one never returns; Roy gets a notice | layers §8.4 (Roy 2026-11-30) | live only on Roy's confirm |
| A theme's own questions | only a question WRITTEN for a theme counts as deciding it (`grow.ownsTheme`), never a mapped effect; a theme without one gets its own story at the next build / weekly, and at once when it goes live from a question | layers §8.4 (Roy 2026-11-30) | any question touching it counted |
| Tails and flags | each row's `tail`: the chance its net moves by LARGE (`industries.TAIL_AT` = 3) each way, near and far; flags `crisis` / `upside` for a market or sector row at ≥ 25% or up 10 points in a week (`flags.TAIL_AT`, `TAIL_RISE`, provisional) | coverage §6 (Roy 2026-11-30) | — |
| Calls | 60% to win or lose, AND the same side at 60%+ on the questions still OPEN alone (`industries.callSide`, the score's `open` and `held`, kept on save): an answered question is a path chosen; it moves the score but cannot make the call (Roy 2026-11-27) | base §11.5 | — |
| Answered questions | carried while their effect lasts (`carryAnswered`); events before the network left out; after an answer, the follow-ups under it carry the story; an effect fades by EVENTS through them, never by prices; a LONE answered question (nothing under it) gets follow-ups, or its path closes and its effect stops (Roy 2026-11-27, trees §6.0; built: `horizon.pathClosed`, `grow.loneAnswered`) ; only what happened ON OR AFTER the day a question was asked (`asked_on`) answers it — the update is told, and the resolution check's `before_asked` refuses the rest, the question staying open (Roy 2026-11-27: a war already running answered "is there a strike on Iran?"); a WRONG answer is reopened by Roy from the board (`review.reopenNode`: live again with its last odds, its grading undone, follow-ups at the next weekly); `scripts/situation-check-answers.mjs` lists suspect old answers, changing nothing | horizons §3, trees §8 | — |
| Missing outcomes | a weekly review attacks the options; resolutions checked against what the option assumed | outcomes §2, §3 | — |
| Follow-ups from the review | REMOVED in trees step 6 (Roy 2026-11-26): the review only adds missing answers and rewords; every follow-up comes from Grow, inside the limits. As built (20%, two levels) until then | outcomes §6, trees §6 | — |
| The description each week | rewritten from news and the live questions as WHAT IS UNDECIDED, no odds | layers §13.2, trees §6.1 | — |
| Watcher | one look a day (22:00 UTC); material news waits as `pending` | outcomes §7, §7b | every 3 hours (plan §9) |
| Budget | $10 a week, event updates only. Builds, rebuilds and weeklies: a second weekly ceiling, checked before each paid step, stop = gap (Roy 2026-11-26; amount from the first dev weekly, built in step 6) | watch.js, trees §6.1 | — |
| Models | Roy 2026-11-26: Sonnet 5.5 for the network on prod as well, NOT YET applied ("nothing on prod yet"): it is `SITUATION_MODEL=claude-sonnet-5-5` on Render when Roy says; repeated runs kept (odds 3, mapping 2). Until then prod: Opus 5.5, Sonnet 5.5 for the watcher's triage. Tests on dev: `SITUATION_TEST_MODEL` (axl_dev only, runs once each) | plan "built differently" §3; each step's model, effort and runs: `models.js` | the house model setting (plan §4) |
| Grading | the pass rule on NEAR, unchanged; follow-ups graded only if their branch happened; per layer by origin | base §11.5, horizons §5, trees §7 | — |
| Access | Roy and Marce only (allow-list); Axl is its voice | base §11.6 | — |
| Company links | a company question is linked to EVERY live question (main and the other parts'), applied both ways: the main side spreads and scores with the company questions beside it as fixed sources, the company side with the main network fixed; the week's new main questions linked to the company questions once (Roy 2026-12-03) | layers §8.9 | up-links kept, not applied (layers §8.6) |
| Company contract | every PICKED company holds win / lose × near / far, medium or large, filled by a part's question or a mapped main branch; one call a pass at the build and the weekly grow; quiet held 28 days; contract questions beside the part's limit (Roy 2026-12-03) | layers §8.10 | — |
| Company follow-ups | weekly, every open part: answered questions first, then live answers, ≤ 2 an answer, depth 3, in the part's own limit; every open part keeps a live EARNINGS question — EPS against the consensus written and answered by CODE (beside the limit), and a story-line one (segment, margin, guidance) written by the model and answered by the review (Roy 2026-11-29) | layers §8.8 | v1: no follow-ups in the company layer (layers §8.6 5) |

## Loop guards (trees §6.1)

Growth: limits at every update. Self-belief: the description carries no odds. Double counting: checked, none (answers first, anchors after; `situationDoubleCount.test.js`).
Rewording: not within 4 weeks. Already holding: spreading caps, links by move, no description circle, the watcher's
one-time pending run.

## Open

Wiring: every scheduled and manual build is a tree build, and a rebuild the trees' "B" (trees §6). Trees: step 6 BUILT 2026-11-26; a dev check on Sonnet (a tree build saved to dev, then one weekly) to see follow-ups appear, resolve and drop, and to set `SITUATION_BUILD_WEEKLY_USD` (unset = no ceiling). Open: a rebuild of a tree network (today it would add the fresh states' questions as candidates, not rebuild the trees). Company layer: layers §12.6, §12.9, §12.10. Company follow-ups (layers §8.8): not yet seen live are a follow-up under an ANSWERED company question and an EPS question answered by code (the first reports fall in December–January). The odds call came back EMPTY now and then (no gap named; dev 2026-11-29: the Mortgage REITs' grow 2 of 6 runs) — CAUSE found 2026-11-30: the model sometimes names an option by its LABEL ("Below zero") instead of its key (`negative`), so `combineRuns` weighed every answer 0; on dev one run is asked, so one such answer emptied the batch. FIXED at the source: the odds and network calls' schemas take the asked questions' KEYS as an enum on every `option` (`network.optionField`), so a label cannot be written; `network.optionKey` (a label read as its key) stays as the backstop; the grow's one retry stays. THEME CODES (2026-11-30): `model.checkIndustry` cut codes to 20 characters, a theme's is up to 26 — `T_optics_in_data_centres` was stored cut, a user's question re-scored it as two rows and the save's unique index refused it; now `CODE_MAX` 40, the dev rows repaired. A weekly whose exposures are not read looks only at the industries the run before scored, and now says so in its gaps. Minimum net size for a call: held back. A busy industry split out into its own reading (layers §4.1, e.g. semiconductors, banks vs insurers): later (Roy, 2026-11-26).
