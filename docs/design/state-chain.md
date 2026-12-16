# The state chain: from the world to the position (2026-12-04)

Status: CONCEPT — agreed with Roy in conversation on 2026-12-03/04; his calls are in §9. Since built: Prometheus
(prometheus-company-layer.md) and Proteus (proteus-setup-layer.md). §11 (2026-12-06): events and links — SPEC AGREED, building.
This doc is the concept only; each layer gets its own build doc when it is picked up. Existing pieces it stands on are named in §12.

Roy's aim (2026-12-04): one chain where every layer takes a STATE, asks its own QUESTIONS, and hands down a sharper state —
from the world, to a company, to a trade, to a setup, to a position — and a position stays tied to the reasons it was
opened for.

## 1. The one idea: predict the event, not the price

What failed before (the industry tests, the screener lab, the day-trade tests, the playbook, Prometheus's first calls)
tried to predict an OUTCOME — a price — from present and past facts, technical or fundamental. This chain predicts the
EVENTS that move prices, one step back, and lets the price follow from them (Roy: "chaining wasn't the problem").

So the first proof of the whole chain is measurable and comes early: **are the event odds right** (calibration — the 70%
things happen about 70% of the time)? Questions resolve in weeks and months; prices take a horizon.

## 2. The layer contract (the same at every layer)

```
  INPUT STATE  ──►  the layer's own QUESTIONS, each with its optional answers and their odds  ──►  OUTPUT STATE
```

- **A state carries its reasons.** The output is never a bare number: the questions and answers that produced it travel
  down with it, so every layer below — and the position at the end — knows WHY.
- **A layer's questions go back into the network**, linked sideways and up, and are resolved and graded like any other.
- **Changes flow down.** When an input state changes (a question resolves, a call flips, a layer revises), the layers
  below are re-judged — on EVENTS, not on every drift of odds.
- **Each layer is graded on its own claim** (§7), so a loss says which layer was wrong.
- **No indicators and no patterns** at any layer. Measured facts (σ, history) are INPUT — a base rate — never the answer.

## 3. The chain

```
 LAYER        INPUT STATE                          ASKS ABOUT                        OUTPUT STATE
 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
 Network      the world                            macro · sectors · industries ·    every entity's paths, near and
                                                   themes                            far, with odds
 Prometheus   the company + every question         the business                      THE TRADE
              leading to it, from above and
              from other companies
 Proteus      the trade + the company state        the price path                    THE SETUP
 The book     the setup + the account + live       does it fit this user, now?       TAKE (size) · SKIP · ADJUST
              positions + the user's mindset
 Mentor       the setup as the book took it        (none — he builds)                A MONITORED SETUP
 Talos        a monitored setup                    (waits for the entry)             THE POSITION
 Talos        the position + everything above it   the position                      HOLD · ADJUST · CLOSE
 Grading      the closed position                  each layer's claim                back into every layer (§7, §8)
```

Everything down to the setup is the HOUSE's view — shared, the same for every user, never bent by one account. The book
is the only PERSONAL layer.

## 4. The layers

### 4.1 Network (exists — the situation network)
Questions on macro, sectors, industries and themes; every entity holds its win / lose × near / far contract. Its output
for a company is the company's STATE: every question that leads to it from above and from other companies, with odds,
direction, size and window.

### 4.2 Prometheus — the company layer (the network's continuation)
Spec and build plan: **prometheus-company-layer.md** (2026-12-04) — it supersedes the sketch below where they differ
(the target from the VALUATION weighted by the odds, σ only for the band; BUY · HOLD · SELL per horizon, short allowed;
his odds, calibrated; Luna; the revision triggers incl. analyst actions and a 30-day maximum).
- **Input:** the company state (§4.1) + fundamentals + the web + filings and reports + past and coming events.
- **Asks:** the company's own questions — the events of the business (a guide, a contract, a launch, a filing, a print).
- **Writes them into the network**, linked sideways (peers, suppliers, customers) and up (its industry, its themes). They
  move those entities' scores and are resolved and graded like every network question.
- **Output — THE TRADE:**
  1. **Is there a trade?** "No trade" is an honest answer, not a PASS.
  2. **The horizons, and the direction on each** — the horizons the company calls for, set by him per company (§9);
     a name can be down short term and up long term.
  3. **A price target on each horizon**, from today's value moved by that horizon's paths and their odds.
- A short-horizon target sits inside the stock's own noise more often than not (the median target's move ≈ a third of a
  six-month σ, measured 2026-12-03); it is shown with its σ band so it never reads as more precise than it is.

### 4.3 Proteus — the setup layer
- **Input:** the trade + the company state. His measured profile (the stock's σ on each scale, how often moves of each
  size happened — `stock_profiles`) is the BASE RATE his odds start from, not the answer.
- **Asks:** questions on the price path, each with its optional answers and their odds — e.g. "does it trade back to X
  before it reaches the target?", "which level, broken, means the trade's reason is gone?", "how far does it run on this
  horizon?".
- **Output — THE SETUP:** limit entry prices, stops, targets, per horizon of the trade. No indicators, no patterns.

### 4.4 The book — the personal layer
- **Input:** the house's setup + the ACCOUNT (capital, buying power, open risk, drawdown, workspace) + LIVE POSITIONS
  seen through the network (which questions each one hangs on: "4 of your 6 positions need the CPI question to go
  well") + the user's MINDSET.
- **Mindset, both kinds (Roy):** STATED (goals, risk tolerance, horizons, what they will not trade) and INFERRED (what they
  actually do — close early, skip setups, override stops — and the current state: a loss streak, a drawdown, unusual
  activity). What is inferred is SHOWN to the user.
- **Output:** TAKE at a size · SKIP · ADJUST what is already held.
- **The rule:** the book may shrink, skip or slow. It may ENLARGE only when the house says so AND the user confirms (Roy).
  It never flips a direction.

### 4.5 Mentor — the builder (the one non-judgment step)
Turns the setup the book took into something a monitor can check and a broker can take: the account it sits in
(live / paper / manual), the order type, the size, the conditions. He does not re-decide the trade.

### 4.6 Talos — waits, then judges the position
- **Before the entry:** watches the monitored setup; the entry condition met → the order → THE POSITION.
- **After the entry his input is the position** (Roy: "Talos becomes judgement because his input/state is the position"):
  the position + the trade's reasons + the setup's levels + the live questions they rest on + the book.
- **Asks:** is the reason intact? has the path changed? what does a question that resolved above mean for this position?
- **Output:** HOLD · ADJUST (move the stop closer, the target, the size) · CLOSE.
- **The stop loss is holy (Roy).** It lives in CODE and fires even if the model, the chain or the network is down. Judgment
  may tighten a stop or close; it never widens or removes one.
- **Woken by events only** — a question resolves, a call flips, Prometheus revises the trade, the book changes — never by
  every move of odds (churn, and cost).

## 5. What travels down (sketch)

Each state is a document that names its parent state and the questions it rests on:

| state | holds | rests on |
|---|---|---|
| company state | the entity's paths with odds, near / far | network questions |
| trade | trade? · horizons · direction + PT (+ σ band) per horizon | company state + Prometheus's questions |
| setup | entries · stops · targets per horizon | trade + Proteus's questions |
| book decision | take / skip / adjust · size · why | setup + account + positions + mindset |
| position | the order, the fills, the live levels | book decision + every state above |

The exact schemas are each layer's build doc.

## 6. Re-judgment: how a change flows down

A change at one layer marks every state below that rests on it as needing a look. Only EVENTS trigger it: a question
resolves, a call flips, a layer revises its own output, the book changes. A plain drift of odds does not. The stop is
never part of this — it is code (§4.6).

## 7. Grading: every layer on its own claim

| layer | its claim | graded by |
|---|---|---|
| Network | event odds | resolution — calibration |
| Prometheus | his questions' odds; direction and PT per horizon | resolution; the price at each horizon |
| Proteus | his path questions' odds; entries filled, stops held, targets reached | resolution; the bars |
| The book | the size, the skips | the closed positions it sized or skipped |
| Talos | hold / adjust / close against the path not taken | the bars after his act |

A closed position grades the whole chain at once — which layer was right, which was wrong.

## 8. Learning

The model is not trained (no weights change; too few cases to fine-tune). The chain learns by its OWN GRADED RECORD
coming back in as input — the record is part of the state.

1. **Calibration (code).** Each layer's odds are measured against what happened, and code corrects new odds before they
   pass down ("his 70% came true 55%"). Only past a minimum count of graded cases.
2. **Precedents (input).** A layer asking a question gets its most similar past questions — what it said, what happened.
3. **Reviews that propose (Roy approves).** A layer's misses are reviewed for a pattern; the review PROPOSES a change to the
   layer's prompt or rules; nothing rewrites itself. (The network's outcomes review already works this way.)
4. **Weighing by skill (code).** Where layers disagree, the better-graded one counts more. Past a minimum count only.

Limits: learn slowly (minimum counts, logged, reversible); recent cases weigh more (regimes change); some things NEVER
learn — the stop, the book's never-enlarge-alone rule, confirmations. The user's inferred mindset is the book's own
learning, kept apart and shown to the user.

## 9. Decided (Roy, 2026-12-04) and open

1. **Horizons — set per company.** Prometheus sets the horizons that fit the specific company (its business, its coming
   events, how it moves); there is no fixed pair for every name.
2. **When Prometheus runs — every time the network names a name.** A name the network names (its company layer, its
   feed — today `situation/feed.js`) is a run of Prometheus on it.
3. **The overlap — Prometheus writes the companies' questions.** The company layer's questions are his (§4.2); the
   network's company parts stop writing their own when he is built. Mentor's place below the trade: later.
4. **Order of building — as proposed:** the layer contract, then Prometheus (the hinge — everything below needs the
   trade), run on PAPER and graded beside what works today; nothing changes on live until a layer's grades earn it.
5. **Learning (1) and (4) apply on their own** once the counts are met — they are arithmetic, logged and reversible
   (Roy, 2026-12-04; prometheus-company-layer.md §10); only (3) waits for Roy.
6. **Prometheus's spec — agreed** (prometheus-company-layer.md): input adds the Street's short- and long-term targets
   and analyst actions; questions = what can make it go up or down; PT from the valuation; BUY / HOLD / SELL (short
   allowed); his odds with calibration; Luna; revised on events — incl. the network's paths and the calendar changing
   the company's state — at most 30 days apart. LIVE and measured from day one, not a shadow run (this replaces "on
   PAPER" in point 4 for Prometheus).

## 11. Events and links: every known event questioned, every question tied down to the setup (2026-12-06)

Status: SPEC AGREED (Roy, 2026-12-06 — §11.6). Roy, 2026-12-06: "every known event is questioned" · "keep the connection between
questions down to setups and later down to positions" · "the eps fix shouldn't be plaster" · "the effect as usual — from
above and from the sides, and to above and to the sides, and to setup".

### 11.1 Why — what the first Proteus pass showed
- Proteus's report questions had nothing from the house under them: his reaction odds were his own guess (8 of 29 flat,
  e.g. 35 / 35 / 30), and the same question was asked once per horizon.
- The house had no view to give him. The network holds ONE live EPS question (QUBT, 2026-12-01) across 135 open parts,
  and none on the 50 names with setups.
- **The cause, not a backfill.** The EPS question (companyEarnings.js, 2026-11-29) was written only when a company part was
  first READ (companyParts.readPart → neededEps). One part was read between 11-29 and 12-05; on 12-05 the parts stopped
  writing (prometheus-company-layer.md §11) and Prometheus's runs, which write the company questions now
  (questions.commitQuestions), never call it. And after a report resolves, nothing writes the next one. The mechanism is
  tied to the wrong moment — a reading — instead of to the coverage and the calendar.
- **What already holds:** Prometheus's trade names the questions it rests on (each scenario's `answers`: node_id + option
  + p), and his state's calendar carries a question id where one exists. The breaks are the two ends: events with no
  question, and a setup tied to nothing above it.

### 11.2 Every known event is questioned
- **THE EVENT REGISTER (code).** For every covered name (a live trade — the house's coverage) and for the market, the dated
  events ahead, from the sources we have: the next report with its hour (FMP rows, Finnhub's calendar); the macro calendar
  (FOMC, CPI, payrolls — the Floor calendar's source); the company's dated events in its state (the questions' own dates,
  filings — an 8-K item that sets a date, a deal vote, a lockup).
- **Each event has a live question, written by its OWNER:**
  - a report → two questions in the company's tree: **EPS vs the consensus** (written and answered by CODE — the existing
    epsQuestion / resolveEps) and **the story** (what else the report shows that the case turns on — written by
    Prometheus);
  - a market event → the network's own question (its layer);
  - another company event → Prometheus's question.
- **The EPS question moves to the coverage (the fix).** Code keeps one live EPS question for every covered name whose next
  report is inside EPS_WINDOW_DAYS — written when the name is covered and every day after a report resolves (the next
  one), not when a part is read. Its odds come from Prometheus (his run, like any of his questions) and move by the spread.
- **The check (code):** an event in the register with no live question is a GAP. A gap wakes its owner — Prometheus's next
  run on the name must write the story question (his check refuses a hand-in without it when a report is inside his
  horizon); code writes the EPS one at once. The gaps are listed on the admin card; none is filled by a one-off script.

### 11.3 The links: down to the setup, later to the position
- **Proteus's questions become network questions** — in the company's tree, linked UP to the house's question each hangs
  off (`of: node_id`): a report reaction hangs off the report's EPS and story questions; a "which comes first" off the
  trade's scenarios' questions. He no longer asks a report question the house has not asked, and asks it ONCE per name,
  not once per horizon.
- **His opening shows them:** the house's questions on the name, their options, odds and effects, and the trade's
  scenarios with the answers they rest on. His odds START from the house's: a 90% beat moves the reaction — he may differ
  (a beat already priced in) but says why. Code refuses flat reaction odds against a confident house (a rule, with numbers,
  at the build).
- **The effect, as usual:** his questions sit in the network like any other — the spread moves them from above and from the
  sides when the questions they link to move, and they move the questions they link to (up and sideways), with their own
  weight — equal to the house's from day one (§11.6 3).
- **To the setup:** each setup records the question ids it RESTS ON (`rests_on`: his own, and the house's above them). Then:
  - a question it rests on RESOLVES → a wake (§6: events, not drift) — he redraws or keeps;
  - its odds move by the spread → code recomputes each plan's EV from the moved odds; a plan that falls under the EV floor
    (+0.2R) wakes him (§11.6 1);
  - the trade's revision → the existing trade wake.
- **Later, to the position:** the book's decision and Mentor's monitored setup carry the setup's id and its `rests_on`;
  Talos is woken by a resolution among them (§4.6). Built with those layers, not now.

### 11.4 Grading
- His questions are graded twice: as network questions (calibration, like every question) and against the blind base rate
  (proteus-setup-layer.md §6 7). The house's report odds are graded the same way — so we learn whether the house's view of
  the report improves his timing.

### 11.5 Build steps (agreed 2026-12-06)
1. **The event register + the check** (code): the events ahead per covered name and for the market; the gaps listed.
   BUILT 2026-12-06 — services/situation/events.js, GET /api/situation/events (admin). First read (dev): 152 covered
   names, 152 reports inside 120 days — 151 without an EPS question, 48 without a story one; the market's FOMC, CPI and
   PCE asked, PPI (12-15), retail sales (12-16) and GDP (12-23) not. FRED lists no jobs release ahead yet (the source's
   gap, not the register's).
2. **The EPS question on the coverage**: written by the coverage and the calendar, the next one after each resolution;
   the story question required in Prometheus's check when a report is inside his horizon.
   BUILT 2026-12-07 (Roy: "1. wait 2. at once"):
   - code writes the EPS question in HIS run (companyEarnings.epsQuestion, his part `pro:<SYM>`) when the name has none
     live and its next report (FMP rows) has a consensus; he prices it (price_eps) — never in the network unpriced;
     resolveEps answers it as before (runParts, weekly);
   - his hand-in is refused without the EPS question priced and a story question (decided on the report's day to 10 days
     after — events.storyQuestions, the register's own rule), whatever his horizons: a known event is asked;
   - a gap of his in the register wakes him at once: revision trigger `event_unasked`, first, outside MAX_FULL / MAX_USD
     (its spend not counted against the day's cap). A report today and one without a consensus wake no one;
   - his own questions refuse EPS-against-consensus (code's).
   First count (dev, 2026-12-07): 151 names wake (every unpriced EPS; 48 also without a story) — ≈ $14 at $0.09 a run,
   ≈ 3 hours in one pass. Open: a market gap's question (PPI, retail sales, GDP — the network's), a reader's dated event
   refused without its question (§11.6 2), a failed wake retried daily with no backoff.
3. **Proteus's questions into the network**: `of` links, his opening with the house's questions, once per name, the spread.
   BUILT 2026-12-07 (services/proteus/network.js; model.js, run.js, grading.js; companyParts.runParts):
   - his questions are the hand-in's, ONCE a name (a horizon's own refused); two reactions on one day refused; one equal to
     a live one of his (same kind and day) re-sets that node — his new odds, a fresh anchor;
   - his opening names the house's questions on the name — the report's EPS and story, then the trade's — H1, H2, … with
     their odds now, and his own live ones;
   - `of`: an answer of the house's raises / lowers an answer of his, small / medium / large (the network's link words,
     log-odds 0.4 / 0.8 / 1.4); a report reaction must hang off the report's EPS question when one is live;
   - THE RULE: reaction odds whose largest − smallest ≤ 0.10 (FLAT_SPREAD) hanging off a house answer at ≥ 65%
     (HOUSE_CONFIDENT) are refused unless he says why (`house_why`);
   - in the network: nodes in Prometheus's part for the name (`pro:<SYM>`, a bare one when there is none), `by: proteus`,
     no company effects (a price path is no driver of the case); each `of` a link BOTH WAYS at the same shift — from above
     and to above, equal weight from day one; the weekly company spread (runParts) and the main side's
     (readCompanyNet) move them and by them; never reviewed on the news, never linked to new main questions by a model;
     resolved by CODE when graded (the question waits if the write fails);
   - the readers of the COMPANY's questions leave his out (Prometheus's state, runs and revisions, the company page,
     the Forecast question's check, a user's question's links, the event register's story);
   - the setup doc carries `questions[].node_id` and each scenario's `rests_on.node_id` (step 4 wakes on them).
   Open: the spread is the company layer's weekly cadence (not on every move); the network's own calibration scorecard
   is not checked yet for his rows (§11.4).
4. **The setup's `rests_on`**: the resolution wake; the EV recomputed on the spread.
   BUILT 2026-12-07 (services/proteus/layer.js questionWake, movedEv; run.js `rests_on`):
   - the setup doc records `rests_on` — his questions' nodes and the house's they hang off; each plan its own
     `rests_on.node_id`;
   - once a day after the close, for every plan NOT yet filled (a filled plan runs to its own exits): a question it rests
     on ANSWERED (his, or a house question above it) → a `resolved` wake; the answer it rests on MOVED in the network →
     the plan's EV on the moved odds: target_first × (the answer's odds now ÷ at the hand-in), what it loses going to
     stop_first (the time exit's share kept) — from at least +0.2R to under it → an `odds_moved` wake. Code withdraws
     nothing (§11.6 1); he redraws or keeps;
   - each wake once a doc and key (the run log), inside his usual limits (one run a name a day, the day's ceiling).
   Open: the odds move with the company layer's weekly spread, so an `odds_moved` wake comes at most weekly.
5. **QA / CR** (2026-12-07, a review of steps 1-4; seven fixes):
   - ONE source for the next report: the run asks events.nextReportOf (the register's calendar and rule), on New York's
     day; a report without a consensus writes no EPS question (the source's gap, no wake);
   - THIS report's EPS question (companyEarnings.epsFor: its `report_on` within a week) — last quarter's, still open, is
     no answer, in the register, the run and Proteus's house picture;
   - the hand-in's report check runs again on the questions AS WRITTEN (a question hung under a later one takes that
     one's day); the register reads what the check reads (the trade's questions and the ones its scenarios rest on; the
     network's latest run);
   - an unasked-event wake runs at most MAX_EVENT_WAKES (2) times a name and report, then is held
     (`situation_event_wakes`);
   - the weekly company run writes a question back only as it read it (status, changed_on) — never undoes a resolution
     made meanwhile; a part's links are added and pulled, never the list re-set (Prometheus's commit, Proteus's write,
     the main links);
   - Proteus's questions never keep a part open (ownLive leaves them out); his bare part is CLOSED (spread, not scored),
     a gone one never reopened; his new questions withdrawn when the setups are not saved; an `of` pair given twice
     refused.
5. **QA / CR / docs**, then a pass over the covered names.

### 11.6 Decided (Roy, 2026-12-06)
1. **A plan whose EV falls under +0.2R on moved odds → a wake for Proteus** (he redraws or keeps; code withdraws nothing).
2. **All known events** are registered. Known = dated by a source we hold, or found by a reader:
   - by DATA (code): the report (FMP's rows — date, consensus; Finnhub's calendar — the hour); the Fed's meetings and
     FRED's release calendar (CPI, payrolls, …; fred.provider fetchFedEvents); splits (FMP's calendar); a new listing
     (Finnhub's IPO calendar); a date an 8-K sets (the look's 8-K items);
   - by a READER: a PDUFA, a court date, an investor day, a lock-up, a deal vote, an index change — Prometheus finds them
     (web, filings; his calendar tool already tells him to) and hands each in WITH its question. His check refuses a dated
     event in his hand-in with no question on it.
3. **Proteus's questions weigh in the spread from day one**, like the house's (his calibration corrects them once its
   count is met, §8 1).

## 12. What exists to build on

- The network and its company layer: `services/situation/*` (questions, odds, mapping, contract, company parts, stories).
- Prometheus's grades: `situation_prometheus_trade_grades` (his horizons vs SPY, targets reached; prometheus/grading.js).
- The measured profile: `services/stockProfile.*`, `stock_profiles` (Proteus v2 — σ on three scales).
- Mentor's build lane and Talos's per-candle monitor (talos-per-candle.md); the stop in code.
- Atlas's view of the book on the network (atlas-on-network.md) — the nearest thing to the book layer today.

## 13. The shape, drawn (Roy, 2026-12-16) — DECIDED, not built

![Roy's drawing of the chain](img/state-chain-drawn-2026-12-16.jpg)

Every layer has the same three parts: a STATE (what we know), QUESTIONS (what is undecided), a PREDICTED STATE (the state
judged through its questions with their odds and links). Each layer's predicted state flows into the predicted state of the
layer below it, together with that layer's own questions. Links between questions of different layers run in any direction
(not drawn). Themes (beside industries) and the four indices stay as they are (not drawn for space).

| Layer | State | Questions (who asks) | Predicted state |
|---|---|---|---|
| Macro, geopolitics, sectors | the weekly NOW | the network | its reading: the chance of a rise or fall at each size, the events — a MAGNITUDE, never a price |
| Industries (themes beside) | the weekly NOW | the network | the same, plus what passes down from above (× correlation) and the links |
| Companies | the weekly NOW + its numbers (§9e) | the network: THE BUSINESS only — results, growth, margins, contracts, rulings; the earnings set is a company set | the same |
| The trade | AN ANALYST'S VALUATION on what we know: price, multiple and its range, the Street's estimates, its numbers, flows of shares, the calendar | Prometheus: VALUATION and TIMING only (estimate revisions, the multiple, index inclusion, lock-ups, issuance, buybacks; does a catalyst land inside each horizon) | per horizon: the target, the range, the odds, buy / hold / sell — THE price |
| The setup | the same shape: the trade, the chart's levels, the stock's σ profile | Proteus | the setup |

Decided with it (Roy, 2026-12-16):
1. **The answers' size tags** (small, medium, large) are the MAGNITUDE of an effect at every layer — never a price.
2. **The trade's predicted state is judged from ALL the hanging questions together** — the company's predicted state (every
   question reaching the company: its own, those linked into it, and its parents' through the correlation pass) and the
   trade's own valuation and timing questions — with their links and odds, on one draw. Today Prometheus prices only the 2–16
   answers he names; this closes that.
3. **Business questions belong to the company.** Prometheus stops writing them; the earnings set is written by the weekly
   run for every company (today only his run triggers it).
4. **The setup gets the same shape:** a state, Proteus's own questions, a predicted setup (today he asks none; he picks from
   code's levels). Its questions are to be designed.
5. **One expected return on a company.** The user sees ONE return — the trade's predicted state, per horizon. The network's
   own "expected return" (its magnitudes turned into percent, §9d point 4) comes off the rows and the page; the company's
   reading is shown as odds and magnitude only. One source of truth, never two numbers in parallel.

6. **The history is ARCHIVED** (Roy: "that makes our history work irrelevant, so we archive it and disconnect it from the
   network. After everything will work perfectly we will do the long history and deep learning model project"):
   memory.js / history.js and `network_history` kept, read by nothing; the sizes back to ¼σ / ½σ / 1σ (future-projects.md §9).

Built on 2026-12-16 (steps 1–2 of the order below): the network's percent off the rows and the company page (view.js,
companyPage.js; the frontend's rowReturn shows his target's return only); the earnings set written by the weekly run for every
company of a round (standard.standardWeek, after the ask step; Prometheus's run still refreshes it for a name he judges); the
history disconnected (point 6).

The order: (1) one return on the page; (2) the earnings set in the weekly run; (3) Prometheus on the full company state —
every question reaching the company plus the parents' pass in his draw, an effect or "no effect, because…" for each above a
weight, the network's reading as a check, his state the analyst valuation, his questions valuation and timing only (its plan
to Roy before building); (4) re-judge four names, then all; (5) the setup's questions, designed with Roy.

Open: the name "trade" (proposed: "valuation"); the setup's questions.

