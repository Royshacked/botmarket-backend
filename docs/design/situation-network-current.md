# The situation network: the rules that hold now (2026-11-26)

One page over the six design docs. Each later doc changed parts of the earlier ones; where two disagree, the row below
says which one holds. When a rule changes, change its row here AND mark the old text where it stands.

Docs: base `situation-network.md` · plan `situation-network-plan.md` · layers `situation-network-layers.md` · outcomes
`situation-network-outcomes.md` · horizons `situation-network-horizons.md` · trees `situation-network-trees.md`.

## Status

- **Live build:** the layered build (macro + 11 sectors, separate questions). The tree build (`treeBuild.js`) is built
  through trees step 6 and NOT wired: its update rules (weekly Grow, tree limits, no promotion, no review follow-ups,
  the 4-week guard) switch on only when the run before was built as trees (`stats.trees`). Dry builds: unlimited Opus
  2026-11-25 ($35.59), limited Sonnet 2026-11-26 ($5.09); nothing saved.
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
| Limits | depth 2, at most 35 starting stories, at most 130 open questions (Roy 2026-11-27, was 100), gaps judged on near coverage (Roy 2026-11-26, built); 12 a story (Roy 2026-11-27, for up to 4 sharpening follow-ups an answer) and 8 long starts; a question due within 14 days, with those above it, is kept ahead of all others (Roy 2026-11-26) | trees §5 | cap 20 (base), 20 + 3 a sector (layers §4.4), 30 + 8 long + 6 a story (horizons §2) |
| Limits during updates | the same limits at every update; the one worth least drops | trees §6.1 | nothing (a gap until 2026-11-26) |
| Thin sectors | a sector with fewer than 3 live questions of its OWN (`grow.THIN_SECTOR`) is looked at by the weekly's gaps step every week, news or not, and only its own near questions cover its industries (a macro question naming one does not); an odds batch that comes back empty is asked once more (`odds.giveOdds`) (2026-11-30: the 11-27 build lost all 19 IT questions to empty odds and the network kept 1 IT question for days) | this row | gaps for the sectors with news only |
| Odds | the model, 3 runs; a follow-up's odds conditional on its branch | base §11.1, trees §3 | — |
| Links | branch → option between stories; log-odds shift by the source's move since its anchor; spreading ≤ 10 rounds or < 1 point | plan "built differently" §1, layers §5 | — |
| Mapping | direction + small/medium/large + `starts` / `lasts`, 2 runs, from exposure data and past reactions | base §11.3, horizons §3 | — |
| Windows | near 0–6 months, far 6–24; an effect counts once, in the window it starts in | horizons §4 | — |
| Calls | 60% to win or lose, AND the same side at 60%+ on the questions still OPEN alone (`industries.callSide`, the score's `open` and `held`, kept on save): an answered question is a path chosen; it moves the score but cannot make the call (Roy 2026-11-27) | base §11.5 | — |
| Answered questions | carried while their effect lasts (`carryAnswered`); events before the network left out; after an answer, the follow-ups under it carry the story; an effect fades by EVENTS through them, never by prices; a LONE answered question (nothing under it) gets follow-ups, or its path closes and its effect stops (Roy 2026-11-27, trees §6.0; built: `horizon.pathClosed`, `grow.loneAnswered`) ; only what happened ON OR AFTER the day a question was asked (`asked_on`) answers it — the update is told, and the resolution check's `before_asked` refuses the rest, the question staying open (Roy 2026-11-27: a war already running answered "is there a strike on Iran?"); a WRONG answer is reopened by Roy from the board (`review.reopenNode`: live again with its last odds, its grading undone, follow-ups at the next weekly); `scripts/situation-check-answers.mjs` lists suspect old answers, changing nothing | horizons §3, trees §8 | — |
| Missing outcomes | a weekly review attacks the options; resolutions checked against what the option assumed | outcomes §2, §3 | — |
| Follow-ups from the review | REMOVED in trees step 6 (Roy 2026-11-26): the review only adds missing answers and rewords; every follow-up comes from Grow, inside the limits. As built (20%, two levels) until then | outcomes §6, trees §6 | — |
| The description each week | rewritten from news and the live questions as WHAT IS UNDECIDED, no odds | layers §13.2, trees §6.1 | — |
| Watcher | one look a day (22:00 UTC); material news waits as `pending` | outcomes §7, §7b | every 3 hours (plan §9) |
| Budget | $10 a week, event updates only. Builds, rebuilds and weeklies: a second weekly ceiling, checked before each paid step, stop = gap (Roy 2026-11-26; amount from the first dev weekly, built in step 6) | watch.js, trees §6.1 | — |
| Models | Roy 2026-11-26: Sonnet 5.5 for the network on prod as well, NOT YET applied ("nothing on prod yet"): it is `SITUATION_MODEL=claude-sonnet-5-5` on Render when Roy says; repeated runs kept (odds 3, mapping 2). Until then prod: Opus 5.5, Sonnet 5.5 for the watcher's triage. Tests on dev: `SITUATION_TEST_MODEL` (axl_dev only, runs once each) | plan "built differently" §3, `testModel.js` | the house model setting (plan §4) |
| Grading | the pass rule on NEAR, unchanged; follow-ups graded only if their branch happened; per layer by origin | base §11.5, horizons §5, trees §7 | — |
| Access | Roy and Marce only (allow-list); Axl is its voice | base §11.6 | — |
| Company follow-ups | weekly, every open part: answered questions first, then live answers, ≤ 2 an answer, depth 3, in the part's own limit; every open part keeps a live EARNINGS question — EPS against the consensus written and answered by CODE (beside the limit), and a story-line one (segment, margin, guidance) written by the model and answered by the review (Roy 2026-11-29) | layers §8.8 | v1: no follow-ups in the company layer (layers §8.6 5) |

## Loop guards (trees §6.1)

Growth: limits at every update. Self-belief: the description carries no odds. Double counting: checked, none (answers first, anchors after; `situationDoubleCount.test.js`).
Rewording: not within 4 weeks. Already holding: spreading caps, links by move, no description circle, the watcher's
one-time pending run.

## Open

Wiring (2026-11-26): `SITUATION_TREES=true` makes every scheduled and manual build a tree build and a rebuild the trees'
"B" (trees §6); unset on prod, so prod keeps the layered build. Trees: step 6 BUILT 2026-11-26; a dev check on Sonnet (a tree build saved to dev, then one weekly) to see follow-ups appear, resolve and drop, and to set `SITUATION_BUILD_WEEKLY_USD` (unset = no ceiling). Open: a rebuild of a tree network (today it would add the fresh states' questions as candidates, not rebuild the trees). Company layer: layers §12.6, §12.9, §12.10. Company follow-ups (layers §8.8): not yet seen live are a follow-up under an ANSWERED company question and an EPS question answered by code (the first reports fall in December–January). The odds call came back EMPTY now and then (no gap named; dev 2026-11-29: the Mortgage REITs' grow 2 of 6 runs) — CAUSE found 2026-11-30: the model sometimes names an option by its LABEL ("Below zero") instead of its key (`negative`), so `combineRuns` weighed every answer 0; on dev one run is asked, so one such answer emptied the batch. FIXED at the source: the odds and network calls' schemas take the asked questions' KEYS as an enum on every `option` (`network.optionField`), so a label cannot be written; `network.optionKey` (a label read as its key) stays as the backstop; the grow's one retry stays. THEME CODES (2026-11-30): `model.checkIndustry` cut codes to 20 characters, a theme's is up to 26 — `T_optics_in_data_centres` was stored cut, a user's question re-scored it as two rows and the save's unique index refused it; now `CODE_MAX` 40, the dev rows repaired. A weekly whose exposures are not read looks only at the industries the run before scored, and now says so in its gaps. Minimum net size for a call: held back. A busy industry split out into its own reading (layers §4.1, e.g. semiconductors, banks vs insurers): later (Roy, 2026-11-26).
