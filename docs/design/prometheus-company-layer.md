# Prometheus — the company layer: from the company's state to THE TRADE (2026-12-04)

Status: SPEC + BUILD PLAN — agreed with Roy in conversation on 2026-12-04. Steps 1–8 BUILT on 2026-12-04 (branch
prometheus-company-layer, not merged) behind PROMETHEUS_LAYER, off until Roy drives it; the QA / CR cycle of that day
is in §9.6. NOT BUILT yet (§9.6 lists them): the price-target trigger, the event-driven diff, the switch-day seeding,
the Coverage mode leaving the prompt box, his graded record in his state. The first layer built under
the state chain (state-chain.md §4.2, §9.4). **LIVE and measured from day one** (Roy: "he is usable and measurable right
away") — not a shadow run: his trades are what users see, his questions are the network's, and the grading starts
with his first trade.

Roy's aim: Prometheus is the network's continuation. His input is a company and every question that leads to it; he asks
what can make it go up or down; his output is THE TRADE — is there one, on which horizons, which way, to what price.
"Predict the event, not the price": his questions are events, and the price targets follow from the company's value
moved by those events' odds.

## 1. Input — the company's state

| part | what | from (today) |
|---|---|---|
| The network's questions | every question leading to the company, from ABOVE (macro, sector, industry, theme) and from the SIDES (peers, suppliers, customers), with answers, odds, direction, size, window | the network's latest run + company parts, `C_<symbol>` effects (services/situation/*) |
| The company's own | fundamentals, earnings (the prints and the next date), events and catalysts, filings and reports, news | get_fundamentals, get_earnings, get_sec_filings, FMP stock news |
| The Street | ratings, short- and long-term price targets, recent rating and target actions | get_consensus, get_analyst_actions |
| His past on the name | his last trade, his questions and how they resolved, his graded record on it | prometheus_calls; the new trade store (§6) |
| Price and σ | the price now, the stock's σ on each scale | stock_profiles (Proteus v2) |
| What changed | since his last trade on the name: paths that reached the company, paths gone, odds and effects that moved, calendar events added, moved or cancelled (§7) | code — the state diff (§7.1) |

What he reads from the network is its STATE, not its verdict: the network's call on the company is one line of the input,
and he may disagree with it — saying why. The state is never static: the network's paths grow, close and re-odds every
run, and the calendar fills and shifts — so a re-model sees what MOVED, not only where things stand.

## 2. Tools

- **Kept:** web_search, get_fundamentals, get_sec_filings, get_earnings, get_consensus, get_analyst_actions,
  get_stock_peers, get_options_context, get_short_interest, compute_event_delta, consult.
- **Changed — `compute_valuation` takes scenarios that carry ODDS.** Each scenario (any number, not only bear / bull) has
  its own multiple and/or forward metric, and the answers it rests on. Code prices each one and weights the prices by the
  odds (§5). The model supplies the judgment (which multiple, which number, which answers); code does the arithmetic.
- **New:**
  - `read_filing` — the text of a filing or an earnings call, by section (today he sees filing lists, not their words);
  - `get_company_news` — the name's headlines in a window (fetchStockNews, already used by the company parts);
  - `get_events` — the company's dated calendar: the next print, the meeting, the investor day, a PDUFA, a lock-up, a
    court date, an index event;
  - `read_company_state` — the network's state for this or a neighbouring company (§1, first row);
  - `find_question` — does the network already ask it (services/situation/questionCheck.js's matching, reused);
  - `write_question` — a new question, its answers and his odds, linked sideways and up (§3).
- **Dropped from him:** macro and sector snapshots (the network's), check_broker_symbol and get_market_hours (Mentor's
  and Talos's), remember_about_user (the book's), get_forecast (its content is his input now).

## 3. His questions — what can make it go up or down

The same kind as the company layer's questions today (companyParts' readings, companyEarnings):

- the PRINT and the GUIDE (the EPS question stays code's — companyEarnings `eps`);
- the business's own drivers (a segment, a margin, orders, a contract, a launch, a trial);
- capital and corporate events (a raise, a buyback, M&A, a spin, an index change);
- regulatory and legal;
- how the world reaches it (a network question above, priced for this company);
- suppliers, customers and peers (from the sides, and his own questions going out sideways).

Rules:
- **Events only, never a price.** Each question is DATED (decided by), names its SOURCE (who will say how it ended — the
  company's release, an agency, a court), and has 2–4 answers with HIS odds.
- **Every horizon has at least one path up and one path down**, or he says the horizon is QUIET and why.
- **One question, once:** `find_question` first; a question the network already asks is linked, not written again.
- **His odds, calibrated (Roy).** Raw odds are stored; once his graded questions pass the minimum count, code corrects
  new odds by his record ("his 70% came true 55%") before they pass down — both numbers kept (state-chain.md §8.1).
- They go into the network linked sideways and up, and are resolved and graded like every network question.

## 4. Output — THE TRADE

1. **Is there a trade?** "No trade" is an answer with a reason, never a PASS. No trade = every horizon HOLD.
2. **The horizons — set by him for THIS company** (Roy): each one ends on a date tied to what decides it (the print after
   next, the trial readout, a twelve-month cycle). Between 1 and 24 months; usually one to three.
3. **Per horizon:**
   - **BUY · HOLD · SELL** — a SELL is a short trade (Roy: "like the analysts' verdict today"). The verdict comes from the
     target's implied move against SPY in the stock's σ, by CODE (the bands of today's coverage, rating-bands-sigma);
   - **a price target from the VALUATION** (§5), shown with its σ band — σ never MAKES the target;
   - the ANSWERS it rests on, with their odds;
   - CONVICTION, and WHAT BREAKS IT (the answer that, if it lands, ends this horizon's call).
4. **Each horizon is frozen and graded on its own** (§8).

5. **THE STORY** — the company's whole story in words: what could lift it, what could sink it, the odds and the dates,
   what the trade is and what breaks it. HIS, rewritten at every revision (§7) — it replaces the network's weekly
   company story (situation/companyStory.js writeStories), which stops when he is built.

The trade is a STATE (state-chain.md §5): it names the company state it read, the questions it rests on and his earlier
trade on the name, so Proteus, the book and Talos below know why.

### One name, one story (Roy, 2026-12-04)
- **Covered = in the network.** A name the network holds has his trade and his story; a name it does not hold is not
  covered, and there is no other kind of coverage.
- **A name enters two ways only:** the network names it (§9.6), or a USER ASKS THE FORECAST about it (the Forecast
  mode, forecast-questions.md §3) — the ask is a run of his, and from that run the name is in the network and covered.
  The state of a name new to the network is built from above: its sector's, industry's and themes' paths mapped onto it;
  it has no sideways links until his questions write them.
- **Axl reads his story.** Asked about a covered name, Axl answers from Prometheus's trade and story — no research of
  his own on it. Asked about a name that is not covered, he says so and offers to ask the forecast.
- **The trade and the story are the house's** — shared by every user and workspace; the second user to ask reads it
  at once.

## 5. The price target — from the valuation, moved by the odds

```
  scenario_i  = a path: the answers it needs + its multiple × its forward metric         (model: the judgment)
  price_i     = compute_valuation(scenario_i)                                             (code)
  odds_i      = the joint odds of its answers, from the questions' odds (calibrated)       (code)
  PT(horizon) = Σ odds_i × price_i over the scenarios that settle on that horizon          (code)
  band        = PT ± the stock's σ over that horizon                                      (code)
```

The scenarios' odds must sum to 1 per horizon (code checks; a gap is a "rest of the world" scenario at today's value).
Because the target is ARITHMETIC on stored odds, a change of odds moves it without a model call (§7, the light update).

## 6. What is stored

- **`situation_trades`** (services/prometheus/store.js; built 2026-12-04) — beside the network's records and under its
  database rule (sourceDb.js: a reader process reads the source's trades and saves through the narrow write a Forecast
  question uses). One document per trade state, never rewritten; one LIVE per name (a unique index), a revision CLAIMS
  the live one atomically or is refused as stale: symbol, made_at, model, the input it read (run ids, the
  network's call, the Street at the time, price, σ, and a snapshot of the paths and calendar events it read — what the
  state diff compares against, §7.1), the horizons (end date, verdict, PT, band, scenarios with their
  answers and odds, conviction, what breaks it), `prev` (the trade it revised), `trigger` (what made it: named / asked / switch, or a §7.2 revision).
- **His questions** — in the network's own records (a company part of HIS, source `prometheus`), so the network's
  resolution, grading and links apply unchanged, and they move the network's scores like any company question.
- **The grades** — per horizon, beside `prometheus_calls` (§8).

## 7. Revision — when he looks again

### 7.1 The state diff (code)
After every network run, every company-part update and every calendar refresh, code compares the company's state now
with the state his trade was made on (stored in the trade, §6):

- **paths** — a new path reaching the company (a new question above, a follow-up grown, a new link from a peer, a
  supplier or a customer); a path gone (dropped, closed, resolved); a path's odds or its effect on the company moved;
- **the calendar** — an event added (a print dated, an investor day, a PDUFA, a court date, a lock-up, an index
  change), MOVED (a print pulled forward or delayed) or CANCELLED; an event his trade rests on coming due.

Each change is sorted into one of three:

| change | what happens |
|---|---|
| odds moved on a path ALREADY in his scenarios | the LIGHT UPDATE — code reprices (below) |
| a path new or gone, or a calendar event added / moved / cancelled, that is MATERIAL | a FULL RE-MODEL — his scenarios do not hold it; only he can price it |
| anything smaller | listed, and read at his next run ("what changed", §1) |

**Material** = it could move a horizon's target by ≥ ¼ of the stock's σ on that horizon, or flip a verdict; for a path,
judged from its mapped effect on the company × its odds; for a calendar event, an event on a horizon's decisive date or
one his scenarios name. The thresholds are logged and reviewed with the first month's runs.

### 7.2 The triggers

**A full re-model (Luna)** on any of:

1. a question his trade rests on RESOLVES;
2. the company's own events — an earnings print, a material 8-K, a guidance change;
3. **an analyst action** — an upgrade or a downgrade, or a firm's price target moving 10% or more (Roy: "event also
   include analyst rates");
4. a network call on the company FLIPS;
5. **the network's paths change materially** (§7.1) — a path new or gone (Roy: "networks paths grow and change and
   effect state of the company — Prometheus should know about it");
6. **the calendar changes materially** (§7.1) — an event added, moved or cancelled (Roy: "calendar events can change
   current state");
7. the price REACHES a target;
8. a 2σ move AGAINST the trade with no question explaining it (something he does not know about);
9. a horizon ENDS;
10. **30 days** with none of the above (Roy: "one month max is ok").

**A light update (code only):** when the odds behind a target move (a network run, a re-odds), code recomputes the PT
and the verdict from the stored scenarios. A verdict that CHANGES this way is an event and flows down; a PT that moves
inside its band is not.

**Guards:** at most one full re-model per company per day (triggers on the same day are read together); a name the
network names again while its trade is under 7 days old and nothing above has fired is not re-run.

Every revision is a new trade state with `prev`; the layers below are re-judged (state-chain.md §6).

## 8. Grading (from his first trade)

| claim | graded by | when |
|---|---|---|
| his questions' odds | resolution — Brier vs equal odds, calibration per 20-point bucket (the network's scorecard, filtered to his) | as they resolve — weeks |
| each horizon's verdict | the stock vs SPY from the call to the horizon's end, in the verdict's direction (a SELL is right when it lags) | at the horizon's end |
| each horizon's PT | reached at the end; touched on the way | at the horizon's end |
| the baseline | today's coverage calls already in prometheus_calls — what he must beat | the same marks |

Declared before the start, nothing tuned to the results. The first signal is the questions' calibration (weeks); the
trade's own grade needs horizons to end (months).

## 9. Build plan — step by step, live

Each step: tests, the QA / bug-hunt / conflict cycle, a drive or a live run, then the next. Steps 1–5 build him beside
today's coverage without switching anything; step 6 is the switch.

1. **The trade state and its store** — BUILT 2026-12-04: services/prometheus/model.js (the draft and the stored trade,
   their checks) and store.js (`situation_trades`). No model.
2. **The input gatherer (code)** — BUILT 2026-12-04: services/prometheus/state.js (companyState, stateText); sampled on
   ten names on axl_dev. — one function that builds the company state (§1) for a symbol: the network's
   questions above and sideways with odds and effects, the company's facts and calendar, the Street, his past, price and
   σ. Run it on ten names and read the ten by hand before going on (sample before building).
3. **compute_valuation with odds-carrying scenarios + the PT arithmetic (§5)** — BUILT 2026-12-04: services/prometheus/
   pricing.js (priceScenario, completeTrade, movedOdds + lightUpdate, valuationBase); ratingBand takes a horizon's own
   `months`. A scenario leaves out what holds TODAY (the Street's NTM metric, today's multiple); a stored scenario keeps
   its answers' odds and their joint, so the light update scales his odds by joint now / then (flat takes the rest).
4. **The new tools** — BUILT 2026-12-04: services/prometheus/tools.js (his tool set; read_filing reads EDGAR documents
   and FMP's earnings calls — plan-gated, refused in words), questions.js (write_question holds a question for the run;
   at the hand-in commitQuestions writes the run's into his part `pro:<SYM>`: his calibrated odds, the raw kept, mapped by
   companyParts.mapPart, linked by storyLinks) and calibration.js (§10's correction, off until 40 resolved questions; since 2026-12-07 situation/calibration.js, one
   step for every writer — one-source.md §2.2).
   His parts sit beside the co cap, are not grown by the weekly and get no network story (companyParts). consult is
   not in his set (it needs a desk's context).
5. **The prompt and the run** — BUILT 2026-12-04: prompts/prometheus_trade.md, services/prometheus/run.js (runTrade),
   scripts/prometheus-sample.mjs (dry runs into a report; the sample of 2026-12-04 is in scratch/). — `prompts/prometheus_trade.md`, Luna, the tool set of §2; one run per name returning
   the trade state and his questions. Run on the same ten names; Roy reads them before the switch.
6. **THE SWITCH — he is the company layer:** — BUILT IN CODE 2026-12-04 behind PROMETHEUS_LAYER (unset = today's chain):
   services/prometheus/layer.js (his queue `situation_prometheus_queue`, the runs a tick, the day's revision pass), view.js; the
   company parts open, grow and write stories no more (companyParts, the flag); companyWatch's feed goes to his queue;
   forecast.companyStory carries `trade` and his story; Axl's get_company_view reads his trade (companyView); the
   Forecast mode's company question is a run of his. And (2026-12-04, Roy: "Go") the three it waited on, through ONE
   adapter (prometheus/asCoverage.js: a horizon as a coverage-shaped row, ending within 6.5 months of the day set → the
   swing book): the Forecast view's company page shows his trade and his story in the analyst's place (client
   HouseTrade.jsx, plain words); the Book (Covered, houseBook) and the timing read (bookTiming — every BUY of his is read,
   the network gate is his) are his trades, origin `prometheus`; Mentor's reads (mentorReads) are his trade on the
   build's book — a missing one waits in HIS queue with the build's session, his run settles it — and bookSeed reads his
   horizon on the column. Driven with scripts/drive-prometheus-layer.mjs. Left on coverage (by scope): Atlas, the
   watchlist, an order's research basis. The flag waits for Roy's drive.
   **The QA / CR cycle (2026-12-04; two reviewers, Roy "Yes")** fixed: his queue, grades and calibration are
   `situation_` collections (on prod, a reader, they had opened on prod's own database — a name queued there never ran;
   scripts/rename-prometheus-collections.mjs moved dev's); a reader's tick only hands the trader's waiting reads on;
   his tick has the company layer's gate (SITUATION_NETWORK + SITUATION_COMPANY) and CLAIMS a queue row (one process
   runs it), one queued row a name; the light update keeps today's joint (it compounded on unchanged odds) and the
   modelled input stays the baseline (the reprice beside, `repriced`); a committed question is known to the next
   hand-in's dry check and pq numbers are never reused; the timing read reads a name on both lists once, on the swing,
   with that horizon's "what breaks it"; the Forecast mode's run is under the day's ceiling; a failed trade read is said
   as one; his parts' wording has no internal name. **Decided in it (Roy):** (a) **PROMETHEUS_DAILY_USD="0" writes
   NOTHING of his** — no run (the Forecast question's neither), no light update, no grade, no queue row; (b) **a name
   with no trade: the trader's build queues his run (the user asked, by building), Axl OFFERS the forecast (§10)** — the
   built version had Axl queue a paid run for any name asked about.
   **Not built yet** (the doc above has them; each waits its turn): §7.2 trigger 3 (a firm's PT moving 10% or more —
   `streetOf` keeps rating actions only); §7.1 the diff after every network run, company-part update and calendar
   refresh (only the daily pass runs it); §10 the switch-day seeding (today's covered names, one run each over days);
   §10 the Coverage mode leaving the prompt box; §1 "his past" with his graded record and his questions' resolutions.
   - every name the network names (situation/feed.js) is a run of his, LOSE calls as well as WIN (Roy, 2026-12-04);
   - a user's company question in the Forecast mode is a run of his (in place of today's on-demand company part);
   - his story replaces the network's weekly company story; Axl's company view reads his trade and story;
   - his trade is what users see where coverage shows today — the Forecast view's company page, Axl
     (get_company_view), the Book — and what Mentor builds from until Proteus's setup exists;
   - his questions count in the network's scores; the company parts stop writing their own;
   - cost measured on the first week, and the feed's cap set from it (§10.1).
7. **The state diff and the revision watcher (§7)** — BUILT 2026-12-04: services/prometheus/diff.js, revision.js
   (BUCKET_PCT small 3% / medium 8% / large 15% — a first guess, to review); a trade keeps `modeled_at`; the daily pass
   only so far (the event-driven runs: not built). — the diff after every network run, company-part update and
   calendar refresh; a daily pass over open trades for the other triggers; the guards; the light update.
8. **Grading (§8)** — BUILT 2026-12-04: services/prometheus/grading.js (`situation_prometheus_trade_grades`, daily from his tick
   with the calibration's refit; GET /api/situation/prometheus/grades, admin; no client view yet). — the per-horizon grades, his questions in the scorecard, against the prometheus_calls baseline; a
   read in the admin's view.
9. **The review with Roy** — after the first month: calibration, cost, the diff's thresholds, what he wrote. Then the
   next layer (Proteus on his trades).

## 10. Decided and open

Decided (Roy, 2026-12-04):
- **Live from day one**, not a shadow run (Status; §9.6).
- **The feed sends LOSE calls too**, so his SELLs are made and graded (§9.6).
- **The state is live:** the network's paths and the calendar re-judge him when they change materially (§7.1).
- **Covered = in the network; a user's way in is the Forecast; Axl reads his story** (§4, one name, one story).
- **Names below the liquidity floor** ($300M cap, $1M a day) are run like any other; the trade is MARKED illiquid and
  nothing more — no block: "they can be traded if the chain leads to it at the end" (the book and Mentor see the mark).
- **No limit on user-asked runs for now** ("it's only me and Marcello now"); revisit when there are more users.

- **The feed:** no skipping (the revision rules handle a name he already holds); a cap only as a cost guard, sized
  from the first week's measured cost; over it, the strongest calls first and the rest wait, logged.
- **Calibration and skill weighing apply on their own** once the counts are met — arithmetic on the graded record
  (Platt scaling, shrunk while the count is small, recent cases weighted more; weights by Brier against equal odds),
  every correction logged, shown and reversible, Roy told; prompt and rule changes always wait for him.
- **The Coverage mode leaves the prompt box** — asking the Forecast about a company IS covering it.
- **Axl on a name that is not covered:** plain facts only (what it does, the price, the next print), no view, and the
  offer to ask the forecast.
- **Today's covered names and company parts at the switch:** one run of his each, spread over days; until its run a
  name shows what it has today.

Nothing is open.

## 11. The old coverage ends (Roy, 2026-12-05) — DONE 2026-12-06: steps 1-9 built, deployed, and the old data deleted on both DBs

> "Our rules — a name is covered only if it lives in the network. All the names that don't live in the network — their
> coverage goes away; the names that live in the network get the new coverage. This way the old monitor and coverages
> die. Atlas will look at the new coverages. Positions with old coverages — I'll decide about it soon."

Decided the same day: a name **lives in the network** when it has its own company part (open, `situation_company_parts`),
or he has run it (a Forecast question, a trader's build, a portfolio's ask — each a user asking, §4). A theme's members
alone are not covered: the network calls the theme. The old data is **backed up, then deleted** (Echo / Kairos).

And (Roy, the same day): "1. lets cover the network names 2. get rid of all the others 3. portfolio names — lets
insert them to network 4. portfolio — when building and revising — looks at the new coverage from now." So a name held
in a portfolio or a position is NOT kept on its old coverage: it is put in the network by a run of his, like the
network's own names, and then EVERY old coverage goes — none is kept.

**The census, dev, 2026-12-05:** 569 old coverages (567 active, 2 target hit) — 36 have a company part, 20 are only
theme members, 513 are outside the network. 50 names have a part and never had old coverage. His trades: 4. About 30
old-covered names sit under open paper positions (dev's; prod's are its own and are counted at its step). About 50
files read the old coverage; seven branch on the layer today.

### 11.1 Steps, in this order (each its tests, then the next)

1. **Seed the network's names and the portfolio names** (scripts/seed-prometheus.mjs; dry run by default, resumable, a
   spend cap): every company in an open company part, and every stock held in an open portfolio holding, trade idea,
   paper position or trade — on dev's database and prod's — that has no live trade of his gets one run (trigger
   `switch`). Funds (ETFs) are left out: they are not companies. 2026-12-05: 134 names (82 network, 52 portfolio; 10
   funds out). His run is on Luna (~1¢); a run that writes a question of its own also commits it into the network
   (questions.commitQuestions → companyParts.mapPart and its links), on the NETWORK's model (SITUATION_TEST_MODEL — Sonnet
   5.5 on dev): ~13¢ a name then. First stretch 2026-12-05: 49 names, $4.11. Nothing is taken away before this.
2. **His trades are the coverage, no flag.** `PROMETHEUS_LAYER` goes; the seven layer branches keep their layer half,
   the old half is deleted (houseBook, bookTiming, mentorReads, companyView, situation/forecast companyStory,
   companyWatch's runFeed, forecast.desk). "Is it covered" in one place — the live trades' symbols — for the readers
   that have no branch: industryData.coveredSymbols (and through it its consumers), forecastMap's heat-map mark,
   forecastLists' basket members, watchlist's coverage rows, chain/runner's isCovered.
   **BUILT 2026-12-05:** `layerOn` is gone; one helper, `prometheus/store.liveSymbols`, is "covered" for industryData,
   forecastMap and the chain runner; the watchlist's coverage rows are `watchlist.houseCoverage` (one a trade). Axl's
   company view is read only (his trade or the offer — nothing kicked). The trader's reads wait in HIS queue only (the
   research-queue path, the freshness rule and the second-horizon views went with it: tests/unit/horizonView.test.js
   deleted). companyWatch's reader feed (`readerFeedTick` and its loop — a reader feeding its own research queue) is
   deleted. The company parts' own writing (openings, follow-ups, stories) is OFF behind a seam that defaults on
   (`companyParts._deps.layer`); its code goes in step 6, with feed.js's runFeed / resumeFeed (no caller now).
3. **Atlas on his trades.** `get_coverage` reads `coverageOfTrade` per live trade (+ the gics join it does today).
   Missing on a trade, to decide in the build: `schools` (the mandate's school filter — a trade has none), the Street gap,
   a numeric conviction score (the weight formula's input). `<coverage_refresh>` becomes asking him (askCompany for
   the admin, queueName otherwise). Sleeve sourcing: covered = his trades; a screened name he lacks is QUEUED to him
   (the user is asking, by building — it enters the network by his run), with a settle hook on his queue like the
   trader's; research_queue and researchRun go.
   **BUILT 2026-12-05** (Roy: conviction = "odds of up", schools = "Atlas judges"): `asCoverage.atlasCoverage` — a
   trade's main horizon, `conviction.score` = the summed odds of his UP scenarios on it, `gap` against
   `input.street.consensus`, no schools; `get_coverage` reads it, a sector matched through `normalizeSector` (GICS and
   the screener's words), `school` filters nothing. `<coverage_refresh>` → `queueName`, any role, nobody pinged (his
   revised trade is in get_coverage later). Sleeves: the covered = `liveSymbols`, each name → `queueName` with the
   sleeve as context, settled by `sleeveSource.settleSleeves` from his tick's settle (beside the trader's reads) off
   `queueState` (done after the ask → covered, failed → failed, gone → unresolved). Named names are his runs now (the
   house's spend), no longer billed to the user. The "passed lately" rule went with the research queue.
4. **Positions read his trades (Roy: portfolio names go in the network).** The review triggers (Themis, portfolioChat)
   read his trade's horizon and PT; new stamps (`captureResearchBasis`) are his trade's. A name newly bought that he
   does not cover is queued to him (the user is holding it).
   **BUILT 2026-12-05, not committed** (Roy: "a, main horizon"): services/prometheus/positions.js. The stamp =
   `{ source: 'prometheus', tradeId, coveragePt, band, ends_on, at }` off his MAIN horizon (`coveragePt` keeps its name —
   the split restatement reads it). The review (portfolioChat → `reviewRows` → computeReviewTriggers): his SELL on the
   main horizon → high; a BUY at the stamp gone to HOLD ("the edge is gone"), the horizon's day passed, the price at
   his target (only when the stamp was a BUY — a target bought for) → medium. A steady HOLD is QUIET (Roy, 2026-12-05: a HOLD is "about the market", never "keep it" and
   never a reason to act on its own — what flags is his view CHANGING since the stamp); the "cut since
   entry" only against HIS stamp. Old stamps are RE-STAMPED once (scripts/restamp-research-basis.mjs, dry run by
   default; the old stamp kept as `research_basis_prev`) — never the gap between two analysts. Dry run 2026-12-05:
   dev 9 of 60 open positions, prod 6 of 46; the rest wait on the seeding. NOT APPLIED.
5. **Splits for his trades.** Nothing restates `situation_trades` on a split today (the old monitor did coverage's):
   a split restates his live trades' PTs and bands, as tradeSplit does a position's.
   **BUILT 2026-12-05, not committed**: services/prometheus/split.js, from the hourly split sweep (splitSweep `_io.his`,
   every split, held or not). The live trade → a NEW trade state (`trigger: split`, model `code`, a revision with
   `prev`): input.price, the Street's targets, each scenario's price and forward metric, each horizon's PT and band, a
   reprice's price ÷ the ratio; verdicts, bands, odds, σ and implied moves stay (percent); `modeled_at` stays his;
   `split_through` = the split's day (checkTrade keeps it) — once, and only for numbers set before the split day. The name
   is queued to him (his story speaks in pre-split dollars). His earlier states keep what he said, each marked
   `splits: [{date, ratio}]`; the grades read the PT ÷ those (`splitFactor`) against the split-adjusted bars
   (`pt_split_adjusted` on the grade). A position's stamp (`research_basis.coveragePt`) was already tradeSplit's. Dry
   check 2026-12-05: CAN, SNDK, SLQT split lately — all modelled after, nothing to restate.
   **QA/CR cycle on steps 2-5, 2026-12-05** (two reviewers; Roy "apply 1-8"): "target at / under cost" and "cut since
   entry" only for a long bought on his BUY that is still a BUY; a fill queues only a COMPANY (positions.isCompanyToCover,
   shared with the seed); a split moves only a P/E's forward metric (revenue / EBITDA are totals) and never re-divides a
   reprice read after it; the Book's set-day marks restated for a split (houseBook.restateMarksForSplit); get_coverage
   names a covered company the GICS table cannot place; his tick settles reads and sleeves on EVERY tick, each on its own,
   and a sleeve takes a failed try since its ask as the answer; Axl's and Atlas's prompts on his trades; the review reads
   the STAMPED horizon by its day. Left for step 6: the Forecast view's old-coverage fallback, the Coverage builder mode,
   Axl's <edit> on a coverage row.
6. **The old machinery dies, code first:** the coverage monitor loop (re-rate, remodel, splits, notify), coverageSync
   (and its loop in the network monitor), coverageRefresh, coverageNotify, coverageCommit, the analyst desk and agent,
   the Coverage builder mode, the `/api/analyst/coverage` routes, the analyst card in asking.js, entityLookup's coverage,
   industryVerdictCoverage (Pythia, asleep), researchRun + research_queue, the parts' own writing (buildPart, growPart,
   writeStories) and feed.js's research-queue feed; FE: the builder mode, AnalystSurface,
   CoverageBook / CoverageActions / CoveragePage, the 60 s coverage poll in MainPage, OPEN_COVERAGE.
   Old cards and messages still render (a retired kind, as Echo's).
   **LOOPS STOPPED 2026-12-05** (Roy: "stop the old loops"): the coverage monitor and the scorecard (server.js) and the
   coverage sync (the network monitor) no longer start; their code goes with the rest of this step.
   **BUILT 2026-12-05, not pushed** (BE 16abf1e8 · 390d0c7c · 40dc809c · bundle 1dabfcc3, FE d367dc9 — push them
   together: the old bundle calls `/api/analyst`): (a) the leaves — the monitor, notify, refresh, the house research
   chain, researchRun + research_queue's service, industryVerdictCoverage, feed.js's runFeed and their scripts; (b) the
   analyst desk is RETIRED, not deleted — his key stays in the registry (`retired: true`) so old messages and cards render;
   he never speaks, is never routed to and builds nothing; a floor left on him is Axl's, a tab or card to him is refused
   (stale_card); the Coverage mode left the picker; (c) coverage.service, coverageCommit, coverageSync, coverage.assess /
   remodel and `/api/analyst` deleted; the `coverage` kind has no entity (`entityKind: null`) — out of the context, edit
   and seal kinds; (d) FE: the analyst's pane, the Coverage mode, the coverage book / Radar tab / page / actions, the 60 s
   poll, the coverage kind in the doorways. `OPEN_COVERAGE` STAYS: an old coverage card's button is "Open company" — the
   company in the Forecast view — and opening completes the card (`closesOnOpen`); a revision card that belongs to a
   portfolio review still resumes the review (on the Floor; another design says where the page is and the card stays open).
   The company parts' own writing went last: runParts no longer grows follow-ups, opens parts or writes stories —
   companyGrow.js, its prompt, chooseParts / CAPS and the `layer` seam deleted; buildPart and writeStories stay for a
   user's Forecast question (userQuestion), the reviews, EPS answers, closing, spread and scores go on.
7. **The old data goes** (scripts/delete-old-coverage.mjs, dry run by default; dev, then prod after its deploy, each DB
   its own): back up `coverage`, `coverage_tombstones`, `coverage_sync*`, `research_queue` to backups/, then drop them —
   every old coverage, none kept. Prod's own is counted and shown to Roy before `--apply`. The same script clears the
   retired analyst out of the sessions: `agentState.analyst` unset, a floor on `analyst` set to `axl` (backed up first).
   **SCRIPT BUILT 2026-12-05, NOT RUN** (services/migrations/oldCoverage.migration.js, scripts/delete-old-coverage.mjs): also
   `coverage_sync` / `coverage_sync_log`, `agent_contexts` of kind coverage, and the analyst's seals / summaries / rev /
   links in sessions; the backup is read back before anything is dropped. **Both DBs wait for the deploy:** prod's old
   code syncs its book with dev's both ways daily, so a dev book emptied first is refilled from prod's. Dry runs: dev —
   coverage 569, research_queue 921, contexts 28, sessions 12 (6 floors); prod — coverage 569, coverage_sync 1, sync log
   11, research_queue 610, contexts 41, sessions 3.
   **APPLIED 2026-12-06, after the deploy** (Roy): dev (569 / 921 / 28 / 12; backups/old-coverage-axl_dev-2026-12-06T02-22-06-580Z.json),
   then prod (569 / sync 1 + log 13 — the old code's last nightly sync, 00:08 UTC, one row per DB, before the deploy went live — / 610 / 41 / 3;
   backups/old-coverage-test-2026-12-06T02-24-21-774Z.json). A second dry run on each finds nothing. restamp-research-basis
   --db test then had nothing to do: 46 open positions, 40 on his trades, 6 ETFs (SPY QQQ XLV XLF XLI VEA) he has no trade on.
8. **`prometheus_calls` freezes** — the old analyst's graded ledger is his baseline (grading.baselineOf) and "his last
   calls" in his state. Kept as a fixed record. Its loop was stopped 2026-12-05 with the others (Roy): the open calls stay
   as they were graded last, not graded on to their dates. **BUILT 2026-12-05:** the writers deleted from
   prometheusCalls.service.js (recordCoverageCall, gradeDue, adjustCallsForSplit, scorecard), the seed with them
   (prometheusCalls.backfill.js deleted; scripts/backfill-call-context.mjs archived); pure readers and COLLECTION stay. Not
   in step 7's drop list: both DBs keep the collection (2026-12-06: dev 1211 rows, prod 1258, none `done` — last graded
   2026-12-05). PUSHED 2026-12-06 (180df0e2). **Superseded by step 9 the same day.**
9. **Only his coverage exists** (Roy, 2026-12-06: "i want only the new prometheus coverages to exist") — the frozen record
   goes too. Code: prometheusCalls.service.js and its tests deleted; his grades lose the baseline (grading.baselineOf, the
   admin read's `baseline`) and his state loses "his last calls" (`past` is his live trade only); entryDay and GIVE_UP_DAYS
   live in grading.js; the re-stamp (positions.restampOf) deleted, its script archived. Data (the same
   scripts/delete-old-coverage.mjs, its plan extended): `prometheus_calls` dropped, and on `entities` the old stamps
   cleared — `research_basis_prev` (the old stamp kept beside his) and a `research_basis` that is not his — backed up
   first; it refuses if an open position's own stamp is the old one (none: the re-stamp gave every open one his). Dry
   runs: dev calls 1211, old stamps 31 (22 kept-beside, 9 on closed positions); prod 1258, 38 (16, 22).
   **APPLIED 2026-12-06 on both DBs** (backups/old-coverage-<db>-2026-12-06T03-1*.json). Then his CARDS (Roy: "old chat
   cards should go to"): every chat message he sent (`chat_messages` sender `analyst`, coverage_refreshed /
   coverage_event — dev 1297, prod 679) and his cards in the session timelines (`session_messages` agent `analyst`, kind
   sealed / questions / handoff — dev 95, prod 6), deleted on both DBs after a backup (…T03-21-*.json); the five
   conversations on each whose preview was his card re-previewed. Then (Roy: "delete both, and clean the frontend too")
   the plain lines of a conversation with him in a session (dev 75, prod 20) and Axl's one "saved to Coverage" seal on
   each DB. The card filters are BOUNDED to before 2026-12-04 (OLD_DESK_BEFORE): the new Prometheus still speaks in a
   session as `analyst` (his read on a name, chain/runner.js) — the unbounded run took two such dev rows of the PWR drive
   (2026-12-04), put back from its backup the same hour. Code: his feed retired (`analyst` out of BOT_IDS and
   ADMIN_BOT_IDS, into RETIRED_BOT_IDS, both repos); the client's CoverageEventBubble / CoverageRefreshedBubble,
   `OPEN_COVERAGE`, `closesOnOpen` and pages/openCompany.js deleted; AGENTS.analyst kept, trimmed to what his session
   lines need (brand, role, hue, icon).

### 11.2 Open
- Nothing open from step 3.

## 12. On the new network (Roy, 2026-12-13) — BUILT

Roy: "the questions come out from the company going into the trade state. Prometheus decides if it's buy / sell / hold and
the horizons and the price targets. From the trade state come out questions whose output is the setup state" — and "if I
change the vars on .env, Prometheus gets whatever companies pass the gate I've set". The chain (state-chain.md): the
network's company layer (network-architecture.md) → his trade → Proteus's setup.

- **His input** (state.js) is the new network's company (network/company.js, the one reading the layers below share): its
  NOW's questions with their odds, every answer reaching it from above (its industry's and themes' own answers, and the
  influences to it), its timeline's call read at 6 and 24 months (its own, else its nearest parent's). A company the
  network does not run reads its GICS industry's and its themes' answers only.
- **His questions** rest on the company's questions in the network. A question he needs and it lacks is written in the
  network's shape (a measure or an event; per answer moves / size / starts / lasts; an as-today answer) and committed with
  his trade as an ordinary question on the company's entity, his odds its first price; the network's next weekly run
  prices it again, maps it and checks whether it happened. Gone with the old network: the company parts, the EPS question
  written by code (the network asks every company about its next results day), the story question rule, the follow-up rule
  and end_branch, his calibration and its refit (network/grade.js grades every question, writer `forecast`).
- **His feed** is the companies passing the network's gate (network/policy.js: NETWORK_COMPANY_GATE, _MONTHS), the
  strongest parent call first, once a day from his tick. Names with a live trade are re-judged, not queued.
- **Re-judging** reads the new network's answers (question_resolved); the call's flip compares sides (old win / lose read
  as up / down). The event register's wakes for him (his EPS, story, follow-ups) are gone with them.
- **The S&P** his BUY / SELL rule needs is still read from the old network until the indices are decided (Roy: "the indices
  is a different discussion").
- Not yet moved: **Proteus** still reads and writes the old network's questions (housePicture, company parts); a trade made
  from now rests on new-network question ids his reads will not find there. He is next.

- **Review fixes (same day):** an answer reaching the company both through a parent and through an influence reads as the
  influence (the score's order: own, influence, parent); answers carry down from every ancestor (the sector's, the
  economy's), not only the parents'; the network's records are read once and shared for a minute (a pass over 355 trades
  reads them once); the network's own steps (--redo, the centring check) never drop a question he wrote; a company
  carrying an open question of his stays open at the gate, so it is priced weekly. His live trades from before rest on
  the old network's questions: their first passes see those paths gone and re-model them on the new network, inside
  revision.js's caps (12 a day, $3 a day — about a month for all of them).
