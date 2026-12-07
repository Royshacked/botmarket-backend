# One source of truth for the network's mechanisms

Status: AGREED 2026-12-07 (Roy's answers in §6 and §7); nothing built.

Roy, 2026-12-07: "I want one source of truth and if needed helpers for special layers." And: "About Proteus - not
only eps, every event." Models stay as they are (no test).

The rule (CLAUDE.md): a shared MECHANISM is one service; a layer's own JUDGMENT (what to ask, what it means) stays its
own, as a helper the one service calls.

## 1. Where it stands (inventory, 2026-12-07)

| Mechanism | Shared today | Diverges |
|---|---|---|
| Write a question | `odds.toNodes` → `model.checkNode` for the main build, the user question, the company and Prometheus | four validators (checkNode, Prometheus checkQuestion, Proteus checkQuestion, shapeCompanyQuestion); the weekly news and the outcomes review call checkNode directly; Proteus builds his nodes by hand (`proteus/network.toNetwork`) |
| Odds | `odds.giveOdds` (model, runs combined) for main and company; `update.applyAnswer` for weekly moves | Prometheus's own odds calibrated (Platt); Proteus's raw |
| Links | `network.linksFor` (one model call, one way) for main and company | Proteus's `of`: no model, written BOTH ways |
| Spread | `propagate` + `companyNet.spreadSide` everywhere | — (already one) |
| Promotion | `layers.promote`, sector → macro only | none for company, Prometheus, Proteus; skipped for tree runs |
| Follow-ups | `grow` / `update.growWeekly` (main) | company weekly growth deleted 2026-12-05; Proteus none; outcomes' follow-ups off |
| Resolution | every path ends in `propagate.resolve` | four deciders, four write paths (news model; company review; EPS by code; Proteus by bars) |
| Grading (question odds) | `situation_forecasts` + `scorecard.nodeScores` for the MAIN network only | company questions not graded at all; Prometheus graded from nodes; Proteus its own Brier, on the setup doc's odds — three Brier copies |
| Storage | — | main: per-run snapshots (`situation_nodes`, `situation_links`); company / Prometheus / Proteus: long-lived `situation_company_nodes`, links embedded in the part doc |

## 2. The design: one service per mechanism, a helper per layer

### 2.1 Write — `questions.write(questions, helper)`
ONE path: the helper shapes → `checkNode` (the one validator of the node) → `toNodes` → the store. The layer's own
rules stay helpers that run before it:
- company: `shapeCompanyQuestion` (about, picked);
- Prometheus: no price, no EPS of his own (his `checkQuestion`, trimmed to what checkNode does not check);
- Proteus: his kinds (reaction / calm / first), dates on the bars, `sameKey` re-set (his `checkQuestion`);
- the weekly news and the outcomes review: through the same path, not checkNode directly.
Proteus's `toNetwork` stops building nodes by hand.

### 2.2 Odds — `odds.set(node, source)`
Two sources, one door: the network's model (`giveOdds`) or the writer's own odds. A writer's own odds go through ONE
calibration step, fitted on that writer's own graded rows (today Prometheus's Platt fit; Proteus gets the same once he
has enough graded rows — until then raw, as today). The raw odds are always kept (`p_raw`).

### 2.3 Links — `links.add(links, helper)` / `links.pull(...)`
One writer: validation (both ends live, option exists), dedupe, `STRENGTH_SHIFT`, direction, stamped `by`; added and
pulled, never the list re-set (already so since step 5). Who PROPOSES a link stays the layer's: the links model for the
main and company, Proteus's `of` for his.

### 2.4 Spread — already one (`propagate`, `spreadSide`). No change.

### 2.5 Promotion — WITHDRAWN 2026-12-07: answers travel by links, questions stay where they are written
~~A question whose effects reach enough members of the layer above moves up (today: sector → macro by sectors reached).
Extended: a company question that moves several companies' cases → its industry / sector.~~

Roy, 2026-12-07, asked whether to bring promotion back (the trees had removed it, situation-network-trees.md §4): "each
question leads to an answer that may affect — downwards, sideways and upwards — all questions". So no question moves
between layers; it is placed by what it is about when written (the trees' rule, for every writer), and its answer
reaches every question it bears on through LINKS (the one link writer, 2.3), spread in every direction — companyNet's
two-sided spread (each side moved with the other as fixed sources): the main network's weekly update, Roy's override, a
theme and a user's question spread the main questions with the company questions beside them (UP), the weekly company
run spreads the parts' questions with the main network beside them (DOWN), and the parts' links run company → company
(SIDEWAYS). On dev that day the parts held 1,815 sideways links, 273 down and 182 up. The one-way rule (6, answer 2)
is per PAIR, not per direction. layers.promote stays only for a network not built as trees (none since 2026-11-26).

### 2.6 Follow-ups — one grow rule, the owner writes
A follow-up is a question under an ANSWER (`given`), asked before the answer is known ("if the CEO goes, who
replaces him?"); its odds are conditional on that branch. Today (checked 2026-12-07):
- main: the weekly Grow (Opus) — every live answer gets follow-ups (≤ PER_BRANCH, depth ≤ MAX_DEPTH) or `ends` with a
  reason; the review's own follow-ups are off under trees;
- company: Prometheus may hang a question under an answer when he runs (`under`); nothing asks him to — the parts'
  weekly growth was deleted 2026-12-05;
- Proteus: none (`given: null`);
- when the parent resolves: the main network DROPS the other answers' follow-ups (`dropOrphans`, never graded); the
  company side DETACHES a question whose main parent left (`given: null`, `was_under`) — two rules.
The design:
- ONE rule, in code: every live answer at ≥ FOLLOW_UP_MIN_P, under the depth limit, has follow-ups or `ends` (with
  why). An answer with neither is its OWNER's gap — the same register as the events' gaps;
- the OWNER writes (helper): the network's Grow for its own questions; Prometheus for his (the gap wakes him, inside
  his wake caps — a new revision trigger after `event_unasked`); Proteus for his, the same way (Roy, §7: "Proteus has
  follow ups as the rest") — the gap wakes him inside his own limits, his follow-ups on the bars like his questions;
- written through the one write path (2.1), `given` checked there;
- ONE rule when a parent leaves (2.7) — THE MAIN NETWORK'S (propagate.dropOrphans), on every layer: under the answer
  that happened a follow-up stands (`given` kept, its reach 1 — Roy's NVDA example: "will it be the previous CEO?" under
  "nominates" stays); under another answer, or under a question GONE from the network, it is dropped, never graded.
  Roy, 2026-12-07, asked "which is the real solution that obeys how this network works": a follow-up's odds are "given
  that answer"; with the parent gone the condition is gone, so it goes with its parent — if the event still matters, its
  owner asks it again as a plain question (its own odds, linked to what moves it). The company side's "stands alone"
  (`was_under`) is gone; on dev that day 41 of 42 company follow-ups hung under main questions a rebuild removed — dropped
  at the next weekly company run;
- the owner is woken by the resolution (main: next week's Grow; Prometheus `question_resolved`; Proteus `resolved`).

### 2.7 Resolution — `questions.resolve(node, option, { by, evidence })`
ONE write path for every layer: `propagate.resolve` → the store (guarded on status, as runParts is now) → ONE grade row
(2.8) → the follow-up event (2.6). The DECIDERS stay helpers: the news model (main, company), code on the reported
EPS, code on the bars (Proteus, every event's reaction).

### 2.8 Grading — ONE table, ONE Brier
Every question of every layer, when resolved, writes one row into `situation_forecasts`: its first odds, its odds at
fixed distances before the answer, the answer, the writer (`network` / `company` / `prometheus` / `proteus` / `user`)
and the layer. ONE scorer (`scorecard.nodeScores`) — the Prometheus and Proteus copies go. A writer's calibration
(2.2) is fitted from these rows. Proteus's "against a base rate" stays as a helper column, not a second scorer.
Calls are graded by the same system (Roy, §6 answer 5): one grading service, the benchmark per call a helper — a
company call vs its basket, Prometheus's trade vs SPY, Proteus's setup in R, another class's on its descriptor's.

### 2.9 Storage — one read/write service over the two stores
`questions.read / write / resolve` and `links.add / pull` are the only doors; no reader goes to a collection directly.
The two stores stay behind them (the main network's per-run snapshots, the company side's long-lived nodes) — see
question 1.

## 3. Proteus: every event, not only the report — REDRAWN 2026-12-07, AGREED (Roy: "A"), BUILT (step 4)

Roy, 2026-12-07: "Any known event of the company — reports, merge, FDA approval, contract etc." and "Prometheus don't
have them because he was looking only at reports — make sure we fixed it". This replaces the earlier draft: the market's
events (the Fed, CPI and the other releases) are NOT his required reactions; the COMPANY's known events are.

What dev holds today (2026-12-07): 403 live questions of Prometheus's on 152 names — 334 tied to a report, 69 on other
events on 54 names (FDA 7, court 5, contract 5, trial 4, capital 9, a vote 1, mergers), and NONE carries the event's
day: every one is "by <deadline>" (Vertex's FDA decision "by February 28, 2027", Marvell–Lumentum "close by June 30").
The prompt already says "every known event is questioned", but nothing checks it and his calendar tool shows only
earnings dates and the Fed.

3.1 Prometheus finds the company's events — checked, not only asked:
- His hand-in names the company's KNOWN EVENTS within his horizons (`events`): each `{ what, kind, on | by, question }`
  — kind one of report · fda · trial · deal (merger, acquisition, spin) · vote · court · contract · capital (raise,
  buyback, dividend) · index · product · management · other; `on` its scheduled DAY when one is set (a PDUFA date, a
  shareholder vote, a court date, a readout announced for a day, an investor day), else `by` the deadline; `question` the
  network question that asks it (his, written; or one he links).
- Refused without: every event its question; the report always among them (as today: EPS + story). An empty list is
  allowed only with where he looked (`searched`: the filings, the news, the web) — the search is part of the hand-in.
- The event's day lives on the TRADE's event (`on` / `by`), not on the question — one place, read by the register and
  by Proteus (built so; the draft said the question would carry it).
- get_events shows what the data holds beyond earnings: the 8-Ks of the last 90 days by item (1.01 an agreement, 2.01 a
  deal closed, 5.07 a vote, 8.01 other), a merger proxy's meeting date — and says to search the rest.
- The register (events.js) lists each trade's events: a dated one with its question; one without its question is
  Prometheus's gap (event_unasked, as the report's).

3.2 Proteus reacts to each:
- His picture holds every event of the name within his horizons (the report and each of Prometheus's `events`), each
  with its question (an H handle).
- DATED event → his reaction question `on` that day, hanging off that event's question — the rule's link (`required`,
  as the report's to its EPS today); refused without it.
- OPEN event (no day) → (Roy: "A") his reaction is required too, read on the day the house question is ANSWERED (the
  answer's date: news-dated, so a day or two late at worst; a weekend's, the next session); `by` its deadline. Not
  answered UPON_GRACE_DAYS (10) past the deadline, or the question gone: VOID — his node dropped, never graded.
- The market's events stay out of his required list (he may still hang a question off the Fed's).
- The register's reverse check: an event of a covered name with no reaction of his is his gap and wakes him, within
  his caps (MAX_QUESTIONS 5 a hand-in rises to cover the events: the report + up to 6 others).
- Splits are certain — left out.

## 4. Ready for other assets — currencies, crypto, commodities, plug and play

Roy, 2026-12-07: "I want the system to be ready to absorb the currencies, crypto, commodities in a plug and play as
much as possible." What is agreed for them already (future-projects.md §6, 2026-12-06): USD in the network only;
commodities, crypto and currencies to the network and an asset version of Prometheus; no trading; off the lists,
Mentor and Atlas.

THE RULE: the mechanisms of §2 never know what an asset is. Everything asset-specific lives in ONE descriptor per
asset class; adding a class is a descriptor and its data adapters — no change to the questions, odds, links, spread,
resolution or grading.

The descriptor (`services/assets/<class>.js`, read through one registry):
- identity — how an instrument is named and keyed (`stock:AVGO`, `commodity:CL`, `fx:EURUSD`, `crypto:BTC`); the part
  key becomes `pro:<class>:<id>`, with stocks keeping `pro:<SYM>` (no migration);
- data — its bars, its quote, its news (adapters behind the existing providers);
- its events — what the register lists for it: a stock's report (EPS + story), a commodity's OPEC meeting and inventory
  report, a currency's central-bank meetings and CPI, a crypto's halving / unlocks / ETF decisions; each with its code
  answer when there is one (as EPS by code);
- its place in the network — what its questions' effects attach to: a stock its GICS basket; a commodity its group; a
  currency its country / pair; a crypto its own;
- its benchmark for grading a call — a stock vs SPY and its basket; others on their own move (or a class index);
- what runs on it — flags: network, Prometheus (company or asset version), Proteus, trading.

What is stock-shaped today and moves behind the stock descriptor: the earnings report and its EPS question, GICS
industries and baskets, FMP fundamentals and the Street, SPY as the benchmark, the company look (`situation_company_look`),
the `symbol` field everywhere (→ an instrument id, a stock's id still its symbol).

## 5. Build order

1. Grading: one table, one Brier, every layer (2.8) — the measure the rest is checked by. BUILT 2026-12-07
   (services/situation/grades.js): questions — every layer's in `situation_forecasts` (the main network's per-run rows
   as before; the company side's on answer, from runParts and Proteus's grading: first odds published, `p_raw`, Proteus's
   base rate beside), one scorer (`nodeScores`, with the base-rate column), Prometheus's calibration fitted from his rows
   there; calls — every writer's in `situation_call_grades`, one shape (side, benchmark, edge, right; return or R), one
   summary (`callSummary`); the scorecard adds `writers` and `calls` beside the verdict; GET /api/situation/grades.
   Proteus's own Brier and the per-layer tables went (`scripts/migrate-one-grades.mjs` moves their rows). Not yet: the
   network's industry / theme / market / sector calls are still computed by the scorecard from the runs (its declared
   test), not rows of the call table; the main network's rows carry no writer (read as `network`; a user's question not
   apart); odds at fixed distances before the answer — the company side keeps its first odds only.
2. Write and resolve: one path each (2.1, 2.7); Proteus through toNodes. BUILT 2026-12-07:
   - write: `odds.toNodes` → `checkNode` is the one path for every layer — Proteus's questions now go through it
     (`ids` keeps a re-set node, `extra` carries a layer's own fields; a question it refuses is dropped and said on the
     doc); his own check refuses an answer id the network's would (lower_snake), at hand-in. All 95 questions on the 54
     saved setup docs pass it. The main network's update paths (the weekly news, the outcomes review) call `checkNode`
     itself — the same check; the layers' own checks (Prometheus's, Proteus's, the company's shape) stay their helpers,
     speaking to their writer;
   - answer: `situation/answers.js` — `answerNode` (one shape, `propagate.resolve`) and `answerStored` (a company-side
     node answered over the node as read, then graded); Proteus's grading answers through it (his own `resolveNode`
     write went) and is graded there, his base rate beside. The main network's answers are saved with their run and
     graded on their rows (unchanged); runParts writes its batch over the nodes as read and grades through the same
     `gradeNodes`. The follow-up event on an answer is step 5.
3. Links: one writer (2.3). BUILT 2026-12-07 (services/situation/links.js): `checkLinks` — `model.checkLink` (the main
   run's save validator), once a branch pair, one way (§6 answer 2) with Proteus's link back up (`up: true`) the one
   exception, stamped `by`; `addLinks` / `pullLinks` for the company side's parts ($push / $pull, checked against both
   ends and the part as it stands). The links model's answer (`network.linksFor`) goes through `checkLinks`; Prometheus's
   commit, runParts' new main links and Proteus's write go through `addLinks`. Proteus's `of` are now PROPOSALS the links
   model judges (§6 answer 3, `judgeOf`): its links on his questions, turned to run from the house's down to his; the
   report reaction's link to the EPS question (`required`, marked by `checkOf`) kept when the model gave none between that
   pair; his as proposed when the call fails. One network-model call a hand-in, on the run's cost. Old links stay as
   written: his old two-way pairs (no `up` flag) go when his node is re-set; the main network's stored runs are not
   rewritten (a new link only ever touches a new question).
4. Proteus every event (§3). BUILT 2026-12-07:
   - Prometheus: `events` + `searched` in the hand-in (model.checkEvents, EVENT_KINDS, at most 12; an event's question
     joins `questions`); run.eventRefusal before and after the commit; get_events lists the last 90 days' 8-Ks by item
     (sec.get8kFilings, companyLook.ITEMS); the prompt asks him to look every run.
   - The register (events.js): each trade's events (a gone question = his gap, `event_unasked`); Proteus's reverse check
     (owner `proteus`, by his own "within his horizons" rule — model.eventDay) → proteusWakes → his layer's daily wake.
   - Proteus: housePicture carries the events (`event`); a reaction names its event (`event: H…` / `report: true`) and
     code sets the day (bindEvent: a dated one's first close, an hour unknown → the next session; an open one `upon`);
     every event due is required (checkQuestions), its link the rule's; MAX_QUESTIONS 5 → 7; grading.uponDay reads an
     open one on its answer's day or voids it (answers.dropStored).
   - On dev at the build: 31 names lack a report reaction (now required) and will wake him — 5 a tick, $5 a day.
5. Follow-ups as one event (2.6). **BUILT 2026-12-07:**
   - THE ONE RULE (situation/followups.js): `openBranches` — every live answer at FOLLOW_UP_MIN_P (0.2) or more, its
     question under MAX_DEPTH (4), has a live follow-up or `ends`; the two constants live there (outcomes.js and grow.js
     re-export them). The main Grow keeps its own walk over its question shape (grow.openOf, no floor: its worth ranks).
   - A parent leaving: the main network's rule on every layer (propagate.dropOrphans). companyParts.dropFallen lost its
     "stands alone" (`unhung`, `was_under`): a follow-up under a question gone is dropped with what hangs under it.
   - Prometheus: an answer's `ends` on write_question; `under` may name his own pq this run (4 levels at most); the
     batched end_branch tool ends answers (a pending question's on its option, a live one's written at the save —
     questions.writeEnds); the hand-in is refused while one of his on the name is open (run.followRefusal), the open ones
     listed in his opening (followText); a live one open is his register gap → revision `follow_up_gap`, INSIDE the caps,
     keyed by its branch (MAX_EVENT_WAKES tries).
   - Proteus: `under: "q1.up"` (his own, written before it) and each answer's `ends` (model.checkUnder, openOfMine), the
     hand-in refused while one is open; toNetwork sets `given`; grading.underState waits while the parent is live, grades
     under the answer that happened, drops under another (answers.dropStored); a live one open wakes his layer
     (`follow_up_gap`).
   - The register (events.js): `follow` + `counts.open_branches` per owner; prometheusWakes / proteusWakes after an event gap.
   - Expected wave: none of the 407 live Prometheus questions nor the 112 Proteus ones on dev carries `ends` — every
     revision of a name now ends or follows its answers (one end_branch call), and the follow-up gaps wake names within
     each layer's caps. The 41 company follow-ups whose main parent a rebuild removed are dropped at the next weekly
     company run.
6. Odds: one calibration step per writer (2.2). **BUILT 2026-12-07:** prometheus/calibration.js → situation/calibration.js,
   by writer (WRITERS prometheus, proteus): one store (`situation_calibration`, `_id` the writer — migration
   scripts/migrate-one-calibration.mjs carries Roy's `off` and drops `situation_prometheus_calibration`), the fit on the
   writer's own rows of the one question table. Proteus: his run loads his correction, toNetwork publishes his odds
   through it (calibrateAnswers, summed back to 1) with his raw beside (`p_raw`) and the published as `first_p`; his
   grading pass refits it. On dev at the build neither writer has a graded question — nothing applies yet (40 needed):
   no odds change today. The network's model odds (giveOdds) stay as given — not a writer's own.
7. Promotion beyond sector → macro (2.5). **WITHDRAWN 2026-12-07 (Roy: an answer may affect every question — down,
   sideways, up): nothing to build; answers travel by links in every direction (companyNet, built). See 2.5.**
8. Storage, if question 1 says so. **Move 1 BUILT 2026-12-07 (the doors, no data moved):** situation/questionStore.js —
   every company-side read and write (Prometheus, Proteus, the answer path, the weekly company run, the register, the
   Forecast view, the question check, the scenario, the scorecard, the user's question) goes through one query builder
   (companyQuery) and guarded writes; readHead / headNodes / readNode for the main network's questions beside them. The
   main network's pipeline keeps store.js (a run is more than its questions). Checked on dev: each door's read returned
   the same questions as the caller's own query (530 · 530 · 112 · 23), and the register read through them. The
   register's fallback that read EVERY run's "live" questions is gone. Atlas went M0 → Flex the same day (5 GB, Roy), so
   space is no reason for MOVE 2 (one collection, runs as slim snapshots) — it is decided on design grounds, apart.
9. The asset descriptor (§4): the stock descriptor first, carrying everything stock-shaped, with no behaviour change —
   built alongside steps 2-4, since those touch the same places; a second class then plugs in. **BUILT 2026-12-07:**
   services/assets/stock.js (pure, no imports: identity `stock:<SYM>`, the part `pro:<SYM>` — kept, no migration — the
   events (the report's answers, the event kinds), the place (GICS basket), the benchmark (SPY), what runs on it) and
   services/assets/index.js (the registry: assetOf, instrumentOfPart). The copies read it now: both partKeys (Prometheus,
   Proteus), EVENT_KINDS, EPS_KEYS, Prometheus's grading benchmark, the register's part parsing. The report's EPS
   question, the next report's date, the company look and the Street stay in their services and are NAMED by the
   descriptor; a second class supplies its own (and its data adapters) — the mechanisms do not change. The `symbol` field
   stays a stock's id; another class's instruments get `pro:<class>:<id>` parts. **THE ONE-SOURCE BUILD IS DONE (1-9; 7
   withdrawn; 8's move 2 decided apart). Next: the question caps (§5b).**

## 5b. Next, after step 9: QUESTION CAPS (Roy, 2026-12-07: "Do we really need questions cap — it's cutting the reality
maybe in meaningful places" · "finish the previous build and then we will do that")

Measured on dev that day: the main network's last run considered 615 questions and threw 289 out on caps alone (`cap`
218, `starts_full` 71) — dated events among them (the FCC vote on 2026-12-17, December DRAM contract prices, Q4 PC
shipments), each written, priced and mapped first; the company's single-name parts sit at their cap of 4 (4 of 6);
Prometheus's 8 a run is unused (4 at most) but may bite now that every event is questioned. Proteus 7 (4 used) and a
trade's 40 (29 used) do not bite. What the caps protect, and the plan (AGREED — Roy, 2026-12-07: "Let's finish the
previous build and then we will do that"): double counting → inside
the scoring (a story's weight split over its questions), not by cutting; cost → $ ceilings; what a model reads →
display limits, the network keeps all; the 512 MB quota → MEASURED first (moot since 2026-12-07: Atlas Flex, 5 GB); a
runaway → a guard far above real use that logs loudly. A known event is never cut.

### 5b.1 The build, cap by cap (written 2026-12-07 for Roy's go)

Every CONTENT cap below stops cutting. What it protected moves to the owner named:

| Cap today | Where | Becomes |
|---|---|---|
| The main network's limits: 130 in all, 35 starting stories, 12 a story, 8 long starts, sector places | treeBuild.LIMITS | a runaway guard at 10× (1,300 in all), logged loudly; no story / start / long / sector cut |
| The layer caps: macro 30, a sector 3, sectors 30, long 8, 6 a story | layers.js, network.assemble | gone as cuts; the RANK stays (what a model is shown first) |
| A run writes at most 200 new questions | grow.MAX_QUESTIONS_GROWN | a $ ceiling a run (the cost it protected); the count a guard at 10× |
| Users' questions: 10 places, the oldest out | layers.USER_CAP | gone (a user's question is never cut) |
| A company part: 15 (industry, theme), 4 (single company) | companyParts.MAX_QUESTIONS | a guard at 10× |
| Prometheus: 8 new a run, 12 events, 40 a trade rests on | prometheus/model, questions | guards at 10×; THE LOW BUG fixed on the way (the 40 is checked after his event questions are merged, not before) |
| Proteus: 7 a hand-in | proteus/model | a guard at 10× |

Kept as they are (not content): the $ ceilings (Prometheus $3 + $5 a day, Proteus $5), the wake counts (12 revisions a day,
2 wakes a report), the depth limit (4 — the follow-up rule), MAIN_LINK_CAP (how many links a week are processed — cost).

**Double counting moves into the scoring** (industries.scoreIndustries, the one sampler; companyNet uses it): in a sample,
an effect's weight is split over its STORY — divided by how many of the story's questions act on that industry in that
window. A story asked ten times moves an industry as much as a story asked once. Questions outside any story (`other`)
count alone, as today.

**What a model reads gets display limits, not cuts**: where a list of questions goes into a prompt (Prometheus's state,
the network's build text, Axl's get_forecast), the best-ranked N are shown with "and K more", the network keeps them all.

**Measured before and after on dev**: the scores of every industry on the head before the split and after (how much moves,
and where), the questions kept, a run's $ — reported to Roy before the change ships.

**BUILT 2026-12-07 (Roy: "Go"), local:** the story split in industries.scoreIndustries (`storyKeys`: the main network's
`tree`, else — a company part's question, or none named — the top of its follow-up chain; `split: false` the old sum).
On dev's head: 49 calls before and after, 2 lost (Steel win, Tech Hardware lose), 2 gained (Systems Software win,
Semiconductors win), none flipped; Homebuilding −5.4 → −2.9 (five mortgage-rate questions counted once). treeBuild.LIMITS
→ guard 1,300, no story / start / long / sector places, logged as an error when it cuts; grow's 200 → guard 2,000 and
GROW_MAX_USD $15 a run (SITUATION_GROW_MAX_USD; the 2026-11-30 weekly grew 163 for $6.38 on Sonnet), the rest waiting for
the next run, said and counted (`over_budget`); users' questions never cut (USER_CAP ∞), and no limit on users' company
parts either (Roy: "it's only me and my partner" — none is closed to make room); company parts
150 / 150 / 40 (prompt: "at least 2" for a single company, no upper number); Prometheus 80 a run, 120 events, 400 a trade
— the 400 counted with the events' questions merged (the low bug fixed); Proteus 70. DISPLAY LIMITS DROPPED (Roy, 2026-12-07: "I treat the network as context"): the grow call reads the whole tree on purpose
— measured, 315 live questions ≈ 17k tokens (≈210 a question), ≈70k at the 1,300 guard, well inside the models' windows
and ≈$0.02 a run on Luna; duplicates the model misses are code's (trees.sameQuestion). The layered build (SITUATION_TREES
off, not running) keeps its old caps. STEP 8 MOVE 2 NOT NEEDED (2026-12-07): move 1's doors hide the two stores from
every reader; merging them would migrate data and change the per-run snapshots grading and history read, for no bug.

## 6. Questions for Roy — answered 2026-12-07

Roy: "1a / 2b for no[w] / 3 - why not b? / 4 up like all questions / 5 what about the rest of network grading - same
system for all with helpers for special cases / 6 for now off - that's for later".
- 1 → A: ONE collection for every question (a migration). Built in two moves: the doors first (2.9), then the stores
  swapped behind them — the migration touches one service, no reader. Mind the Atlas 512 MB cap on dev + test.
- 2 → B for now: one-way everywhere; Proteus's "to above" the one exception.
- 3 → B (Roy: "3b"), with the required link kept by code — the links model judges every
  `of` (direction, strength, may add), but cannot drop the link the rule requires (an event reaction off that event's
  house question). Cost: one network-model call per hand-in.
- 4 → (WITHDRAWN 2026-12-07, see 2.5: no promotion — answers reach every question through links, in every direction)
  ONE rule for every question: a question whose effects reach enough members of the layer above moves up —
  company → industry / sector, sector → macro. No exception needed for Proteus: his questions carry no effects, so the
  rule never lifts them.
- 5 → ONE grading system for everything graded, not only odds: questions' odds (Brier, 2.8) AND calls (company calls
  vs their basket, Prometheus's trades vs SPY, Proteus's setups in R) — one service, one table family, the benchmark a
  helper (from the asset descriptor, §4). 2.8's "out of scope" is withdrawn. Proteus's odds calibrated like
  Prometheus's once he has enough graded rows (2.2).
- 6 → off for now, a flag in the descriptor; later.

The questions as asked:

1. Storage: one collection for every question (the main network's too, a run becoming a snapshot of it — a migration),
   or the two stores kept behind one service (no migration)? Proposed: behind one service first.
2. Links: Proteus's are two-way (§11: "to above"), the rest one-way. One rule for all — two-way everywhere, or one-way
   with "to above" only for his?
3. Proteus's `of`: kept as he declares them, or checked by the links model like everyone's?
4. Promotion: company → industry / sector wanted, or sector → macro only?
5. Proteus's odds: calibrated from his own grades once there are enough (like Prometheus), or raw?
6. Proteus on the new classes: decided "no" on 2026-12-06 — kept as an off flag in the descriptor, so it is a switch
   later?

## 7. Follow-ups (2.6) — answered 2026-12-07

Roy: "1. Ok 2. Main network rule 3. Proteus has follow ups as the rest" — the grow rule for every owner (Prometheus and
Proteus too, each woken by his gap); a parent leaving → the main rule everywhere.

The questions as asked:

1. Prometheus's company questions held to the same grow rule (an answer without follow-ups or `ends` wakes him), or
   follow-ups stay his choice when he runs? Proposed: the same rule.
2. A company question whose main parent leaves: dropped (the main rule) or detached and kept (today's company rule)?
   Proposed: the main rule — resolved the other way → dropped; resolved this way → plain question.
3. Proteus: no follow-ups (his next setup is the follow-up)? Proposed: none.
