# The network: one design for every entity (rewritten 2026-12-11)

Status: DESIGN, written again from the beginning (Roy, 2026-12-11: "do the design all over again from the beginning … only at
the end, when it's complete, we will check what is wrong"). Nothing in this document is built yet in its final shape. The live
network keeps running on `situation-network-current.md` until the switch (§13, part 7); then that network's code and its
design text are deleted.

How it is built: this document first, complete. Then the parts of §13 in order. Each part is checked against this document and
the principles (§1) before the next starts (§14); RESULTS (calls, counts, odds) are not judged until every part is built.

Marked **[Roy]**: decided by Roy. Everything else is the proposal that follows from them.

## 1. Principles

**Roy's six (2026-12-11):**
1. **Layers:** macro + geopolitics + sectors → industries / sub-industries / themes → companies → trades → setups.
2. **Each layer has a state.**
3. **A state is influenced** by the questions above it, or by its own possible futures.
4. **A win, in every contract:** above 60%, and more than 40 points between win and lose. The odds are the chance the
   entity's value rises compared to ITSELF, never against an average or a parent.
5. **Plug and play:** a new kind, a new entity or a new source is added with as little change as possible.
6. **A question's possible results can influence** other chains in the same layer, the state they came from, the next
   layer's states, and the layers above.

**Roy's decisions (2026-12-11):**
- Influence skips no layer.
- An "as today" answer pushes nothing. For something already moving, "as today" is its PACE.
- (2026-12-12) A question asks a MEASURE (its as today is its pace, centred by code) or an EVENT (its as today is "changes
  nothing"; "good as expected should move"). The far end leaning down — normal growth is as today, risks are events — is
  not corrected here: "that's a correction Prometheus and Proteus will do".
- (2026-12-12) THE SETTINGS, each changed in .env as the budget grows (services/network/policy.js): the call is above 60%
  OR 40 points ahead ("above 60% or above 40 diff"; was AND); on dev "only upsides": the company layer and its questions run
  only for companies under an industry or theme with an UP call, by month 12 of its timeline ("company layer and questions
  will be only from industries or themes with up calls").
- A call has a size: small, medium or large, by the same rule at each. No single minimum move.
- Every state is written once a week, in every layer, with news or without.
- A CALL is never passed down; a MOVE is.
- Geopolitics is its own entity in the macro layer, beside the economy, with no call (2026-12-11, §2).
- Luna runs every step until the costs are dealt with; the models are picked at the end, by test.
- The UI comes last.
- The largest companies inside an industry's line: left for now.
- Clean code: one mechanism per job, shared by every entity; what is replaced is deleted, not left beside.

**Standing from before:** the indices are an output, never an input; nothing is argued from "priced in"; while developing there
are no limits, only guards that log; a fact is never stated past its source's date.

**What follows for the code (the test of every part, §14):**
- **No step knows a kind.** A step takes an entity and its kind's entry (§2) and does the same thing for all. If a step has to
  ask "is this the economy?" or "is this a sector?", the design is broken there.
- **One mechanism, one place.** Reading news, reading a series, writing a state, asking, giving odds, mapping influences,
  passing, scoring, grading: each is one module, used by every entity.
- **One shape of data** (§3) from the first step to the score. No step converts to an older shape.

## 2. Kinds and entities: the registry

ONE list says what the network's kinds are. Each kind is one entry of the same shape; adding a kind is adding an entry, its
sources and its state prompt. Nothing else changes.

| Kind | Layer | How many | Its parent (above it) | What is under it | Sends influence | Makes a call |
|---|---|---|---|---|---|---|
| economy | 1 | one: the US economy | none | the sectors | yes | no |
| geopolitics | 1 | one: "the world" [Roy] | none | the sectors | yes | no |
| sector | 1 | 11 (GICS) | the economy and the world (the same layer, above it in role) | its industries and themes | yes | yes |
| industry | 2 | the GICS baskets the network covers, kept by hand | its sector | its companies | yes | yes |
| theme | 2 | the live themes | the sectors holding at least a third of its members | its members | yes | yes |
| company | 3 | the covered companies (Prometheus's live trades) | its most specific industry basket, and its themes | its trades (outside this network) | yes | yes |
| index | output | S&P 500, Nasdaq-100, Russell 2000 | — | — | no: it only receives | yes, as an output |

**The economy and geopolitics** ([Roy], 2026-12-11) are the macro layer's state, as two entities: each has its own NOW, its own
sources (the economy official statistics, geopolitics the news of wars, sanctions, trade and diplomacy) and its own questions,
so neither crowds the other out. Neither has a value of its own, so neither makes a call: their answers move the sectors and,
sideways, each other ("the strait closes" → "Brent above $115"). Each open conflict or dispute is an item of the world's
state with its own questions; if one grows too big, it becomes an entity of its own by a registry entry, with no step changed.

Trades and setups (layers 4 and 5) keep their own records (`prometheus-company-layer.md`, `proteus-setup-layer.md`) and read
the company's state; this network ends at the company.

**Same layer** means the entities of one layer: the economy, geopolitics and the sectors are layer 1; industries and themes
layer 2; companies layer 3. **Neighbours** of an entity: its parents, what is under it, and the others of its layer.

**An entry holds:**

| Field | What it is |
|---|---|
| `kind`, `layer`, `word` | its name, its layer, what a reader is told it is |
| `sends` | false for an output only |
| `calls` | false for an entity with no value of its own (the economy, geopolitics) |
| `entities()` | which ones exist now (the themes come and go; a new one needs nothing else) |
| `find(facts)` | its entities now; none for a kind kept by hand (the industries) |
| `parents(e)` | who is above it, as entity codes; what is UNDER an entity is the other way round, worked out once for all kinds |
| `sources(e)` | what it reads: news topics, measured series (§5), filings, its price line |
| `hasState` | whether it has a NOW (§4): every kind but the index; one prompt for all |

Each entity carries its `about` (what it is, in a sentence, for every prompt) and its price in `sources` (a symbol or its
basket's line), used for grading and for the measured moves (§7a).

## 3. The records

Six records, the same for every kind. Each is stored in its own collection, and every change to one is written to the event
log.

| Record | Holds |
|---|---|
| **Entity** | code, kind, name, parents, under, about, sources, active since / until |
| **State** | entity, week (as of), NOW (§4), measured levels at that date, the model and run that wrote it; and what it ASKED that week (§6): its four places, what is under it, the gaps left (2026-12-12, part 4); and what it MAPPED (§7): the gaps left, the model and run (part 5) |
| **Question** | entity (whose it is), the text, its date (`by`), today's level, its answers (§6: each with what it does to the entity's own value — direction, size, when it starts, how long it lasts), which answer is "as today", the answer it hangs under (if any), its status (open, answered, dropped), the week it was asked |
| **Odds** | question, week, the chance of each answer, the base rate written first (§8), the model and run |
| **Influence** | from (a question's answer) → to (an entity, or another question's answer); direction, size, when it starts, how long it lasts, why, the EVENT it began with (§7), the week it was mapped; ENDED (a week) when a later mapping of its entity no longer names it — never deleted |
| **Event** | append only: what changed (which record), when, why, the run and the model that did it |

The OUTLOOK (§4) is not a record: code builds it from these when it is read.

## 4. The state: NOW and OUTLOOK

**NOW** (written by step 3, §9): what is true today, dated and sourced, never an odds.
- what is happening: short dated items, each a fact or a reading, each with its source;
- what decides it: the drivers, each with where it stands today, and what would push it up or down;
- what is undecided, with the date it should be decided;
- the measured levels of its own series at this date (§5), by code;
- the move of its parent, by code (§7a): "it moves about 1.4% for each 1% its sector moves; that explains a third of its moves".

The same shape for every kind; only the prompt's words about what the kind is come from its entry. An entity with no news still
gets a state that week ("nothing new since …").

**OUTLOOK** (built by code, never written by a model): the entity's open questions with their odds, and the influences that
reach it from its neighbours' questions, with their odds.

**The circle guard:** the step that gives an entity's odds reads its NOW and the OUTLOOK of OTHERS, never its own; no model ever
reads its own numbers back as evidence.

## 5. Measured series and their past

A source of an entity can be a measured series (an official statistic, a price, a count). For each, code keeps:
- today's level, with its date, and its average over the last 12 months;
- how far it moved over 3, 6, 12 and 18 months in the past (since 1985 where it exists), as five shares of the past cases;
- for a pace that comes back to its usual level (growth, inflation, a monthly change), its past read from a level like today's,
  and its usual level.

ONE service reads every series and writes these lines; every kind lists its own series in `sources`. **An entity reads its own
series and those of every entity above it** (2026-12-11, part 2): what the economy measures reaches every sector and industry;
a series given to a sector reaches its industries. The asking step (§6)
sets its ranges by them and the odds step (§8) starts from them. A question about a measured series is answered by code when
its date comes (§9, step 2).

Why code: asked to recall them, Luna missed the past badly (core inflation staying in range: 45% given, 73% measured), and
more effort did not change that (2026-12-11).

## 6. Questions

A question belongs to ONE entity. It asks what decides that entity's value; it is written in step 4 (§9) from the NOW, the
OUTLOOK and what is already asked.

**What is asked:**
- what really decides the value of the entity, whenever it is decided ([Roy], 2026-12-12: no limit on how far ahead — odds
  low at first can grow strong or disappear): its drivers, and what is undecided;
- its OWN: never what is already asked by it, by an entity above it, or by an entity beside it;
- never whether an entity or an index rises or falls: that is what the network answers;
- **what is under it, one by one:** every entity under it is accounted for: the question that moves it, or why its own
  questions are enough;
- **follow-ups, only where needed** ([Roy], 2026-12-12): for every answer better or worse than today, whether it opens a
  DIFFERENT decision, on a later date, that matters as much. If so, it is asked, hanging under that answer; the same
  measure read again later is not a follow-up; an answer with none says why;
- none, when nothing is open: the four places (below) then say why.

**Its answers:** 2 to 4, excluding each other and covering what can happen.
- exactly one is "as today" ([Roy] it pushes nothing); today's level is inside its range, near its middle; its range is set by
  how far the thing moved in the past over the same time (§5);
- there is a clearly better answer and a clearly worse one than today, or the question says why one side cannot happen;
- each answer says what it does to the entity's own value: up, down or none, and its size (small, medium, large). Better and
  worse answers equally far from today get the same size;
- a follow-up's "as today" is the world right after the answer it hangs under, and its moves are what it ADDS.

**Its date:** the day it is answered, and what happens that day (a meeting, a release, a ruling); not a window's last day
unless it is decided then. **A date is SET or ASSESSED** ([Roy], 2026-12-12), one rule for every question of every layer: is it
certain that the thing happens by its date? SET: certain — on a schedule or bound to happen (a meeting, a data release,
results, a ruling with a date), its day from its schedule if not known exactly — one question. ASSESSED: not certain WHETHER
it happens by then (a strait closes, a merger closes) — a timing question is asked ONLY then, and such an event is never
left out: a TIMING question asks whether it happens by the assessed day ("not by then" is as today), and the
OUTCOME question hangs under its "it happens" answer, on the same day. The odds multiply: a set date is a timing question
answered yes for sure. "It happens" moves nothing when its outcome carries the move; when the event is itself the move, it
moves and needs no outcome question. A question is answered on a day after its week, with no upper limit; code refuses
one on or before the week. A follow-up is answered no sooner than what it hangs under; an outcome, on its timing
question's day.

**The two places** ([Roy], 2026-12-12, replacing the four NEAR / FAR places): something that could make the entity WIN and
something that could make it LOSE, at any date. Each is filled by a question of its own, an existing question that reaches
it, or a reason that nothing can move it that way. The model also looks at the DATES: a long stretch of its timeline with
nothing of its own decided is a reason to ask (`because: "gap: <day>"`).

**Code holds the rules** above that it can check; a broken rule sends the whole answer back once, with what was broken; what is
still wrong is logged as a gap.

## 7. Influence

An influence goes from ONE answer of a question to:
- **an entity's value** — direction and size on its OWN value (§1.4), when it starts and how long it lasts;
- **another question's answer** — that answer becomes more or less likely if this one happens (a chain across entities).

**Where it may go ([Roy]: no layer is skipped):**
- the question's own entity: written with the question (§6), not mapped again;
- the neighbours (§2): the layer above, the layer below, the same layer.
- **down a layer, by what is measured** (2026-12-12, part 5): where code measured how the one below moves with this one
  (§7a), that ratio already carries this entity's move down, so an influence is mapped only where an answer hits it in its
  own way (more or less than the ratio, or the other way). Where nothing was measured (no price line above, as the economy
  and the world; or none yet below), an influence is the only route, and every clear one is mapped. The prompt shows each
  one below with its measured link or none — the rule follows the data, not the kind.
An influence never jumps over a layer: the economy reaches a company through its industry and its themes. A company exposed in
its own way (an exporter to a tariff) has that as its own question.

**An "as today" answer has no influence** ([Roy]). An answered question becomes part of the NOW and influences through it.

**Every influence carries its EVENT:** the question its chain began with (a follow-up's event is the first question above it).

### 7a. The move of the layer above ([Roy]: "a call is never passed down; a move is")

Code measures, for each entity and its parent, how much it moves when the parent moves (a ratio) and how much of its moves that
explains (`fit`), from daily closes. ONE service for every pair; a new kind is its price line. The ratio is a fact in the NOW
(§4), and in the score (§10) the parent's simulated move reaches the entity through it. The indices are measured too, as facts
about an entity, never as influences.

## 8. Odds

Every open question gets fresh odds every week (step 5, §9), not only those the news touched.
- The model reads the question, the entity's NOW, the measured levels and their past (§5), and the OUTLOOK of the neighbours;
  never its own (§4).
- For each question, first the BASE RATE: how often such a thing happened over a stretch as long as from today to its date —
  from the measured past when the series is measured, else from what is known of the past. Then today's news, as a change
  from the base rate.
- A follow-up's odds assume what it hangs under happened.
- No "priced in". The odds of each answer add up to 1.

## 9. The steps of a week

Every step is written once, runs on any entity of any kind, and writes records and events.

| # | Step | Reads | Writes | Who |
|---|---|---|---|---|
| 1 | Read | the entity's sources | dated news; measured levels | code + news search |
| 2 | Did it happen? | its open questions whose date came, or that the news may answer | answered questions | code for a measured series; a model, checked twice, for the rest |
| 3 | State | the last NOW, the news, what was answered | the new NOW | model |
| 4 | Ask | the NOW, the OUTLOOK, what is already asked above and beside it, what is under it | new questions | model; code holds the rules |
| 5 | Odds | its open questions, the NOW, the measured past, the neighbours' OUTLOOK | odds | model |
| 6 | Influences | new questions, and those whose odds or NOW changed; its neighbours | influences | model; code holds the reach |
| 7 | Pass | every influence and every measured ratio | the moves, by event | code |
| 8 | Score and call | the moves | the timeline: odds of a win and a loss at each size by each month; the call | code |

**Order:** steps 1–6 run layer by layer from the top: layer 1, then 2, then 3, so each entity asks after its parents asked and
sees their questions. Steps 7–8 run once on the whole network.

**When:** the whole week once a week, for every entity ([Roy]). Between weeklies, a daily look runs steps 1–2 for every entity,
and 3–6 only for those whose news or answered questions changed something; then 7–8.

### 9a. The week is an UPDATE, and every change ripples until it settles (2026-12-15; built the same day)

[Roy]: "we need to anchor all things - weekly run isn't re mapping everything, it's an update." Measured on dev: the same
questions priced a day apart with almost no news between (2026-12-11 and 2026-12-12, each the median of 3 runs, 196
answers) moved 3.4 points at the median, 8+ points for one answer in ten, 10+ for 6%. Priced from scratch every week, a
company at 60% can read 55% or 65% with nothing new. The old network did not: its weekly run was an update (one decision
per piece of news; untouched questions kept their numbers; only new options and questions mapped; a link moved its target
by how much its source MOVED since the target was last set, `situation/propagate.js`; a full rebuild only monthly).

**1. Anchors.** Every answer's odds and every link carry an ANCHOR: the value, when it was set, and why. A week starts from
the anchors, never from scratch.

**2. Carry forward unless there is news.** Steps 1–3 (read, did it happen, state) run every week as now: that is how we
learn what changed. Then:
- **Odds (step 5):** an entity is priced only if its state has a dated new item since its anchors were set, or a question's
  date came close enough that time alone moves it (the prompt says so). The rest keep last week's odds with no call.
- **A move needs a reason.** The model sees last week's odds and says, per question, what changed and which way. Code refuses
  a move without a dated new item behind it. A move under the DEAD BAND (a setting, about 3–5 points) stays at the anchor:
  it is within the measured noise.
- **Influences (step 6):** only new questions, and those whose text or answers changed, are mapped. Existing links carry
  forward.
- **The repeated runs:** with anchors, one run on what changed may be enough (Roy decides; today odds and influence take the
  median of 3).

**3. THE RIPPLE: one shared mechanism for every change** ([Roy]: "So the ripple is true for all changes? Shared
mechanism"). Every change reduces to the same input: **an answer's odds moved, or a link was added, changed or removed.**
That is a new question priced and mapped, news moving a question, a question resolving (its answer 100%, the rest 0), a link
added or dropped, a user's question or a theme added mid-week, the code-written earnings questions. Each hands its change
to ONE service, the ripple, which:
1. spreads it in CODE along the links: a link shifts its target by how much its source moved since the target's anchor
   (log-odds, as `situation/propagate.js`), never by its level, so an unchanged source moves nothing;
2. calls the model only where a spread move passes the RE-CHECK threshold (a setting, about 5 points): the model re-checks
   that question once, told what moved and why, and its answer becomes the new anchor; smaller moves stay with code;
3. repeats until no answer moves more than SETTLE_BY (1 point);
4. rescores the entities it touched (steps 7–8);
5. saves what moved, by how much, and from which change.

Guards (runaway guards that log, not limits): the circle guard (an entity never reads its own outlook back, §4) and a round
cap. Who DECIDES stays with its step: the odds step decides how news moves a question, the influence step decides a new
question's links; the ripple only spreads ("share the pipe, not the judgment").

Downstream follows the ripple's output the way it follows the week's now: Prometheus re-prices a trade when the odds it rests
on move, For Today follows its inputs. Whatever caused a change, it reaches trades and the list the same way.

**4. Costs per step.** The week records its cost by step (read, state, ask, odds, influence, ripple), so the first anchored
week can be compared with the 2026-12-12 full run.

**5. A rebuild.** A full re-price and re-map stays possible (`--redo`), for a changed prompt or rule, never as the weekly.

**Built (2026-12-15):** odds.js (toPrice, settle, carried; the prompt shows LAST ODDS and asks `changed`; DEAD_BAND 0.04,
TIME_DAYS 30), ripple.js (RECHECK 0.05, MAX_ROUNDS 5), week.js (the ripple before the final score; the cost by step logged).
Influences were already an update (toMap: only new questions or odds moved 10 points). The repeated runs stay at 3 (Roy
decides). Not yet: a user's question and the code-written earnings questions are priced when made and reach the rest at
the next weekly run's ripple (a mid-week ripple would rescore the whole network on every one); the first anchored week
is 2026-12-18.

### 9b. Sizes: one shared mechanism, the effect and the regular move (2026-12-15; built the same day)

[Roy]: "how do I know about size? Is semiconductors 55 percent up a little or 55 percent blow upwards?" The score already
holds the ladder (the chance of rising, and of falling, by at least small / medium / large: semiconductors near 55 / 50 / 44
up, 35 / 30 / 25 down, so when it moves it moves big), but the page shows one number and the sizes are units, not percent.

**One service for every entity** ([Roy]: "a shared mechanism to all"). A size is read from two parts ([Roy]: "the move
should be effected from the effect itself (a big contract vs a small contract) and the regular move the way Prometheus
measures it"):
1. **The effect:** the size the network gives each answer for each entity it reaches, small / medium / large, relative to
   that entity (the model's judgment, as now).
2. **The regular move:** the entity's own σ over the window, measured from its price line the way Prometheus measures a stock
   (stockProfile: three scales, stretched with time). It turns a size into percent: small ≈ 0.65σ, medium ≈ 0.7σ, large ≈ 1.1σ
   (measured from the memory, 2026-12-15 — §9c; first set at ¼ / ½ / 1σ).
   Prometheus's size guide (`SIZE_SIGMA`) moves into this service, so trades and the network use the same numbers.

**Which entities get which, for now** ([Roy]): the service takes an input saying which kind it reads.
- **Companies and the indices** (they have prices): the effect AND the move, so a size reads in percent of their own usual
  move ("44% to rise 20%+").
- **Sectors, industries, themes** (no price line yet): the effect only, as small / medium / large. When a group gets a
  price line (a fund, or its members' basket), it switches to the first kind by its input, with no change to the mechanism.

**Shown:** the ladder in one line per window ("Near: 55% up (44% by a lot) · 35% down (25% by a lot)"), in percent where the
entity has a move; on the heat map a mark for a big move likely.

**Built (2026-12-15):** services/sizes.js (SIZE_SIGMA, horizonSigma, sigmaOfProfile, sizeMoves, ladderOf; BIG_AT 0.35);
kinds.js `sizedByMove` on company and index; Prometheus reads the guide and σ from it; network/view's windowView carries
`ladder` and `big`, the entity page in percent for a company or index (its stored profile's σ over the window). On dev:
semiconductors near 55% up (44% by a large move), BIG; SPY near 39% up (13% by 14%+); 44 of 166 map tiles BIG. A volatile
name's far window reads large (NVDA ~120% over two years: its month σ 24.5% stretched): the same σ Prometheus uses.

### 9c. Memory and learning: the network does not start from a blank page (2026-12-15; ARCHIVED 2026-12-16 — state-chain.md §13 point 6)

[Roy]: "our system now works in a good way but it behaves like market began to trade the moment the network went live";
"we agree on entity memory so we will not start from zero"; "the real test will be ahead of us and not behind us"; "the
system should be accepting [our local model] as a plug in".

**What it serves.**
1. Context: every entity starts from what already happened to it, not from 2026-12-11.
2. Sizes tuned on history: what small / medium / large really mean in percent, per kind of event and industry.
3. Odds tuned: history tunes the BASE RATES the odds start from ("DIS beat 6 of the last 8"); whether "70%" means 70% is
   learned only LIVE, from the frozen weeks (past odds rebuilt with hindsight are not predictions).
4. Every entity or company that arrives later gets the same: two years backfilled on entry (a plug-in rule).
5. The foundation of a learning system that trains on wide history and keeps training, a model of our own included.
6. The user's return: past events still acting, and the market sensitivity that gives the normal return.
7. A trustworthy normal move (σ): measured steadily over history (NVDA's 24.5% a month, measured over a crash, fixed).
8. How long effects last: starts / lasts learned per kind of event, not guessed.
9. Timing for Proteus: how much of an effect lands on the day and how much drifts after decides before / on / after.
10. Charts and heating / cooling with a past instead of two points (HEAT_SHOWN can return sooner).

**A company's move is three parts** ([Roy]: "a company's normal drift ... also made by the events that created the whole
sentiment about the company. It's not just an automatic drift"):

| Part | What it is | Explained by |
|---|---|---|
| Market | moving with the market × its sensitivity (beta) | code, from prices |
| Events | what its results and events added or took away, including what is still acting | the memory (the event table) |
| Mood | what is left after both: the story the crowd believes, re-rating | the measured LEFTOVER |

- The NORMAL RETURN is the market part only. A stock's own past average is never the normal: it holds its events, which the
  memory counts, so it would count them twice.
- The mood is measured, not assumed: per company, the move neither the market nor the events explain. Tested (does a
  strong leftover persist or reverse?) before it counts; a first measure of crowd sentiment (future-projects.md).
- A user's expected return from a plan's entry to its exit: market + events still acting + mood (if it tests) + news ahead
  (§9b), each shown as its own part.

**Memory: what and how long.** Every entity except setups (a setup is a plan from its trade and the chart; it gets the memory
through its trade, and its own past is already kept and graded). Two years back, the far window: anything older has finished
acting on every scale we use, and two years gives 8 quarters of earnings to measure with. An answer in memory counts only
WHILE IT ACTS (its starts / lasts), the same rule as the questions ahead.

**Filling it, cheapest first.**

| Part | How | Cost (estimate; the 2026-12-12 full weekly run was $16.57) |
|---|---|---|
| Earnings, 8 quarters, every company in the network's industries (not only those read) | code, FMP: results against the Street AS IT STOOD that day, guidance, dates | ~$0 in model calls |
| The real effects (move beyond the market at +1 day, +1 week, +1 month, +3, +6 months) | code, prices | ~$0 |
| Economy series | code | ~$0 |
| What happened to each entity (deals, rulings, policy…) | the model, one pass per entity over past news; every question written AS IT WOULD HAVE BEEN ASKED THEN | ~1–2 weekly runs, ~$15–35 |
| Links for past events still acting | the influence step, only those still acting | ~$5–10 |

About $20–50 once, not a replay of 104 weeks (~$1,700): history records what happened, it does not re-price old odds.
Measured first on the 11-entity sample (~$1–3) before the full build. Scope: every entity above companies (~167); earnings
for every company in the network's industries; model-built events for the companies read today (40); a company the gate
opens later is backfilled on entry.

**Learning (documented methods, chosen to be readable).**
- The event table: one row per answered question — entity, date, kind, answer, size label, what was expected then, and
  the move beyond the market after it (event study: MacKinlay 1997).
- The learned numbers: normal move (robust: a longer window, spikes capped, or EWMA / GARCH); market sensitivity; size in
  percent per label, kind and industry; share priced on the day; drift and its half-life (post-earnings drift: Ball & Brown
  1968, Bernard & Thomas 1989); how long it lasts; base rates; odds calibration (isotonic / Platt, the Brier score — live).
- How: medians, not means; shrinkage stock → industry → all (empirical Bayes: few events pulled to their group); decay
  curves per kind; nothing learns from its own calls, only from prices and real answers.
- The check: walk-forward with a gap (purged; López de Prado 2018) — fit on year one, predict year two, live only if it
  beats today's fixed rules (¼ / ½ / 1 σ, all on the day, no drift). History TUNES; the weeks ahead TEST.

**Ongoing learning.** Each answered question and each week's prices join the table; numbers update with recent events
weighted more (slow forgetting: markets change). Refit monthly on the latest two years, the newest month tested first; the
old numbers kept if the new do worse. Each trade records which version priced it; one switch rolls back.

**Deep learning: where it can earn a place.** Our own events stay too few for a neural network (hundreds to tens of
thousands, and old ones lose value). The one deep, clean history is EARNINGS for the whole US market — 20+ years, ~300,000+
events with the Street's estimate as it stood (data cost: an FMP plan that serves it; a separate, later project). On it:
trees first (LightGBM / XGBoost — the strongest on tables), then a neural network, each as a challenger; our network's own
events tune them on top. Other events stay statistics plus ongoing updates.

**The new model: trained on SCHEDULED EVENTS (Roy, 2026-12-15 — a separate, later project).** The model is clean when it is
trained step by step through history (it never sees past its date); what leaks is what an LLM writes for it about the past —
which questions to ask (it knows what turned out to matter), the odds and sizes it gives, even the wording. So the long
history is built only from questions nobody chose with hindsight: SCHEDULED events, known with their date and their possible
outcomes in advance — earnings (beat / miss), FDA decisions (approve / reject), Fed meetings (cut / hold / hike), economic
releases, court dates, elections; and prediction-market archives (Kalshi, Polymarket: questions written then, with the odds
as they stood each day). On them the model learns BOTH:
- ODDS — what was known before (features) → the chance of each outcome; the label is what happened.
- SIZE — after each outcome, the move beyond the market at +1 day / +1 week / +1 month, and how much drifts after the day.
THE CONDITION: every feature AS IT STOOD before the event — the Street's estimate that morning and its revisions, the beat
record, the options market's expected move (the market's own size forecast: the model learns when it under- or over-reads),
the Fed futures' odds that day (CME), a drug's phase and the agency's record; never a later revision, and the failed
companies kept (survivorship). Earnings is the deep set (~300,000 events over 20 years, the fuller FMP plan); FDA, the Fed
and releases add smaller clean ones. Its place: a LEARNER (the plug-in slot below), a challenger beside the live numbers on
weeks it never trained on; recent years weigh more. The network keeps asking what may happen next (the LLM's job is the
present); the model says what each answer is worth and how often such things happen, and corrects the network's odds once
live weeks pile up. The one place it may give odds directly: scheduled events, earnings first.

**Two plug-in slots** (one contract each, the house's plug-in rule):
1. LEARNERS (new): an event's features in (entity, kind, size, industry, normal move, recent move, date); out: expected
   effect, share on the day, drift and fade, how long it lasts, an odds correction. Behind it: the statistics first, then
   trees, then OUR OWN MODEL — in the Python repo (pandas, statsmodels, scikit-learn) or as its own service, writing its
   numbers to Mongo for the backend to read. A registry of learners with versions; CHAMPION live, CHALLENGERS run beside it on
   the same live weeks touching no trade; a challenger takes over only by beating the champion on weeks it never trained on.
2. LANGUAGE MODELS (exists): each step's model comes from one table (network/models.js) and the OpenAI-compatible provider
   talks to any model served that way — a LOCAL language model (open weights on vLLM / Ollama, perhaps fine-tuned later on our
   own questions and answers) plugs in by configuration (`local:…`), under the same champion / challenger rule.

**Traps and guards.** Look-ahead (the estimate as it stood that day); hindsight in model-built history (earnings by code
first; events with the outcome hidden, graded apart); too few events (shrinkage); events overlapping (split by expected size,
windows marked); only today's companies (keep the failed ones FMP has, the bias noted); a changing market (two years,
monthly refits).

**Where it stands (2026-12-15).** Step 1 DONE: $0.08 an entity (two searches + one call), 15 entities measured. Step 2
BUILT (normalMove.service.js + sizes.blendedMonthSigma). Step 3 BUILT and RUN IN FULL 2026-12-15 (network/history.js: every entity
above companies + the 40 read companies; half-year searches, quarterly for the economy and the world, the current year
searched again ([Roy]: "a last event check at 1.1.2026"), each empty quarter once more; earnings by code 5 years; a group
keeps only what reaches most of it; each event's `expected` then; the study at +1 … +126 days × moves.js's ratio with the
S&P — one measure; industries and themes on moves.js's member line, about 13 months of it). Step 4 BUILT: the ratio with the
S&P is moves.js's `M_SPY` move — the same one the history reads, not measured again (normalMove.service.js marketPart), normal
return = ratio × NETWORK_MARKET_RETURN (0.07, the S&P's long-run PRICE return) — the climb, never the market's news (the ripple
carries that).

**The full run (2026-12-15), $49.53 for 212 entities.** Saved: companies 40 (1,631 events, 1,592 priced), industries 143 (1,614,
827 priced — the member lines' 13 months), sectors 11 (182, all priced), themes 11 (120, 80), indices 4 (96, 71), the economy
(34) and the world (47) unpriced by design; Research & Consulting found nothing twice. What it says, companies:
- HOW BIG — the move beyond the market, noise taken out, in the name's σ over the span (+21 / +63 days): news judged large
  ≈ 1.2σ, medium ≈ 0.77σ, small ≈ 0.72σ; earnings ≈ 1σ whatever the surprise's size (on day 1 a large news event is 2.5× a
  medium one). × 0.92 (σ beyond the market / the whole σ) → SIZE_SIGMA small 0.65 · medium 0.7 · large 1.1 (sizes.js). The
  three labels stay ([Roy]: "in the future there will be an ongoing learning system") — re-measured as the memory grows.
- WHICH WAY — weak once the event is known: the label's direction is right at +21 days 51–54% of the time, the median move
  its way under 2%. What carries direction: guidance (+5.1% at 21 days), earnings (+2.0%, the known drift), surprises over
  expected events. So the edge is in forecasting an event before it happens (the network's questions), not after it.
- GROUPS barely move beyond the market after their events.

**Order (each step Roy's go).** 1. Measure on the 11-entity sample (cost per entity). 2. The normal move fixed (all sizes
rest on it). 3. Earnings memory by code + the event table + the event study. 4. Market sensitivity → the normal return.
5. Model-built events for entities and the 40 companies; backfill on entry. 6. The learned numbers, walk-forward against
today's rules. 7. The return line (market · events · mood · news ahead) on the company page and rows. 8. The learner slot,
registry, champion / challenger, versions. 9. Later: the full-market earnings table; trees, then our own model, as
challengers.

### 9d. The memory read (ARCHIVED 2026-12-16, with its expected return — state-chain.md §13; 2026-12-15; Roy: "a, build 5, 1 and 2 … show [the return] not as a separate part but the main part"; built the same day)

The memory is FACTS — what happened, dated on its day, with what it did to the price beyond the market — never odds: no step
reads its own past odds back (the circle guard holds). services/network/memory.js.

1. **Context (state, ask, odds).** Each prompt carries WHAT ALREADY HAPPENED, chosen by code: the events still acting (date +
   lasts_months past the week), then the latest large or surprising ones, MAX_LINES 10, and a company's record. The ask step
   never asks what is in it again; the state step reads it as how it got here.
2. **Base rates (odds).** A company's record against the Street, by code: its last 8 reports beat / missed, the median move
   beyond the market by the second day, and from then to a month after. The odds prompt reads it as the base rate first.
3. **Past events in the score (option a).** Learned every score from the whole memory (the ongoing learning): the trimmed
   mean move beyond the market in the event's own direction at +1…+63 trading days, by its size (an earnings report its own
   curve), companies only, at least 30 events a curve. What counts of a past event is ONLY what is still to come: the curve
   at 63 days minus the curve at its age, never below 0 (the price already holds the rest). Certain, from the first month,
   the company's own — never passed down (its memory is its own move beyond the market), never starting its near / far clock
   (that stays its first FUTURE effect). Put in units on the event span's σ (sizes.EFFECT_MONTHS 3). Learned 2026-12-15:
   earnings +1.75% by day 2, +1.92% at 63 days; large news +4.7% by day 2, +1.8% at 63 (gives back: nothing left); medium
   +0.6% → +1.0%; small noise. So a past event adds little — 4 near calls of 83 moved a size on 2026-12-12.
4. **The expected return — the size of return a user sees.** Buying today and holding to a date: the MARKET's part (the ratio
   with the S&P × NETWORK_MARKET_RETURN) + the NETWORK's (the score's average move to that date in σ, each part's own size
   added up — every answer known by then and the past events still moving it — × the name's σ over an event's span). On each
   company / index window ("expected about +6% by Jun 13, 2027 · …"), on each of the house's horizons (company page: the
   what-to-do text ends with it; the list rows: "target $X · expected +Y%", his target's % when there is none).
   **Open (found building it):** the network leans up — over the 40 read companies the median expected move beyond the market
   is +0.8σ by 6 months and +2.4σ by 24 (85% positive; NVDA +138% over two years, Disney +35%). Beyond the market should
   average near nothing; the sum of many answers each priced and sized on its own overstates it. The calibration the memory
   is for (§9c step 6: odds and sizes walked forward against what happened) is what fixes it — not done.
5. **The memory keeps growing** (week.js, before the ripple and the score): the week's answered questions join it (the
   network's own events), new reports join it (code), events younger than 126 trading days are measured again, and an entity
   read with no memory gets its two years built (history.buildHistory, about $0.20; found empty: a marker, built once).

**Changed 2026-12-16 (Roy: "history as a context … odds and sizes tuned from history leave for now … size — the future
events' possible effect on price against itself, and the drift from solved questions that still have effect; market effect
— put it aside for one go").**
- **Point 3 is gone: the memory moves no score.** The learned curves were history tuning. Counted instead by rule (size ×
  the share of its period still ahead), the memory's events piled up on the side each stock had already gone — NVDA 24
  acting, 20 up; its 12-month return +95% → +388%, Disney +22% → +116% — because the price already holds most of each and the
  history found mostly the stories of the way it went. History is context only (point 1, point 2); tuning it waits for the
  learning model (§9c).
- **Solved questions count** (score.solvedParts): the network's own answered questions, while their effect lasts, by their
  size × the share of their period still ahead (windows.stillAhead: from the answer's day + `starts`, over `lasts`; "years"
  is OPEN_ENDED_MONTHS 24), on their entity and on every entity their influences reached (those in force when answered),
  passed down to children like any answer, never starting the near / far clock. Certain: it happened.
- **The market's part is a setting, off** (NETWORK_RETURN_MARKET, policy market.in_return): the expected return is the
  network's alone until Roy turns it back on.

### 9e. A company asked as its analyst would (2026-12-16; Roy: "the earning questions should come out from the last earning reports … be more sophisticated"; "the agent should act like an analyst"; companies first)

The problem it fixes: NVDA's +138% two-year network move was +2.44σ from eight future "does its EPS beat?" questions and
+1.23σ from eight "does it raise its guidance?" ones — each leaning the way its record leans, with nothing known of the far
ones, and beating is not all a report is read for.
1. **Its numbers, by code** (factSheet.js, one service read by the ask step, the odds step and the earnings set): its last 8
   quarters (revenue, growth on the year and the quarter, gross and operating margin, EPS against the Street's), its next
   report (the Street's revenue and EPS, the growth they imply on the year-ago quarter) and the Street's path by fiscal year
   (revenue, EPS, implied growth). Only what was filed by the day; a failed read is no sheet, logged.
2. **The ask step, for a company** (ask.ANALYST, in the message of kinds that report): ask what its analyst would — the debate
   about it and what settles it; growth against its last reports and the Street's path; margins; customers, orders,
   competitors; supply and execution; capital and management; dated catalysts — each resting on a number or fact in the
   material. Never the reports' questions code already asks. Other kinds later, if it works.
3. **The earnings set** (standard.js): every report inside 24 months asks whether its revenue grows faster than the Street's
   path, about on it (within 3 points or 15% of it, the wider; "as today") or slower — the next report on the Street's
   estimate for it, a later one on its fiscal year's growth; its "today" is the growth of its last reports and the path.
   Only the NEXT report asks its EPS against the estimate and its guidance. A standard question the set no longer writes is
   dropped when it runs again, unless its day has come.
4. **Thin information** (odds prompt, every kind): the fewer facts a question rests on (far, no estimate, no set date,
   nothing in the state), the closer its better and worse answers stay; a record or base rate alone never carries it far
   from even; the odds move as facts arrive in later weeks.

**The shape (Roy's drawing, 2026-12-16): state-chain.md §13.** Every layer is state → questions → predicted state; the
network's predicted states are magnitudes, never a price; the trade layer (Prometheus) judges every question reaching the
company with its own valuation and timing questions into the one price a user sees — the network's "expected return" (§9d
point 4) is to come off the page.

## 10. The pass, the score, the call

**The score is a simulation:** in each simulated world, every open question gets one answer, drawn by its odds (shifted by the
answers already drawn that influence it, §7); every event happens or not, once, for everyone.

**In each world, the moves (the pass):**
1. **Down, once:** layer 1, then 2, then 3. An entity's move = its own questions' answers + the influences that reach it from
   its neighbours' answers + its parent's move × the measured ratio (§7a).
2. **Up, once:** what an entity's answers send up is only its OWN — never what reached it from above ([Roy]'s "no echo").
3. **One event counts once per entity:** every part of a move carries its event; when one event reaches an entity by several
   routes, only the most direct counts (its own question, then a direct influence, then a parent's move).
4. Then it stops: a world has one pass down and one pass up; a new state starts new questions next week, never in the same run.

**The timeline** ([Roy], 2026-12-12: "we have the timings — we don't need this division"; replacing NEAR / FAR): every answer
moves the value on the DAY IT IS KNOWN (as decided before: the move is on the day), placed in its month from the week. An
entity's score is its timeline: for every month up to the last answer's, the odds counting every answer known by then. A
reader asks it at any date (score.readingAt); past its last month the reading stays, nothing more being decided. `starts`
and `lasts` describe the business effect and do not move the day. Nothing is cut off far ahead.

**The win** ([Roy]): at each month of the timeline, the share of worlds where the entity's own value rises by at least a size, and falls by at
least it — small 1, medium 2, large 3 (one large influence, or smaller ones adding up). The call is up or down when that side
is above 60% and 40 points ahead of the other; its size is the largest at which it still holds. Below small is flat. The
indices are scored the same and make the same calls, as an output. An entity whose entry says it makes no call (§2) is
not scored.

**Several questions on one subject** (the Fed, inflation) are not added as if independent: they are linked (§7), so a world
draws them together.

## 11. Grading

- **Odds** by what happened: each answered question against the odds it had.
- **Calls** by the entity's own price over the window (§2 `price`); against the average is shown beside, never as the verdict.
- **The control:** the same question asked plainly, with no network, with the same meaning of a win.
- **Plain for now** ([Roy], 2026-12-11): a call is right when the entity's price moved its way over the window. The sizes get a
  price later, if needed (fixed percents or the entity's own σ).
- **Stability:** the same week run twice gives nearly the same calls.
- **THE FORWARD TEST STARTS 2026-12-18** ([Roy], 2026-12-13). From that week on a week's final score (the end of its run) and
  its control are written once: no step runs a frozen week with `redo`, and the store refuses to change them. Rules, prompts
  and settings may still change; every call carries the week it was made, so a change counts from then (dated in §17). The
  weeks before 2026-12-18 stay open for testing and are never graded.
- **Where the grades go:** the house's ONE grading system (house/grades.js), as writer `forecast` (the control:
  `forecast_control`); the old network's rows stay as writer `network`.

## 12. Models

ONE table: step → model, effort, runs (`services/situation/models.js` today; it moves with the code). Luna for every step
until costs are dealt with ([Roy]). At the end, two or three models on the same saved week, step by step; the cheapest that
does the job well. Measured 2026-12-11: Luna's effort (low / medium / high) did not change the odds' accuracy; the history
numbers given by code are what helps (§5).

## 13. Building it

The new network is built in its own folder, `services/network/`, beside the live one, so the old folder is deleted whole at the
switch; the new code imports nothing from the old. Parts in order; each
starts only when the one before is checked (§14).

**On a sample first** ([Roy], 2026-12-12: "advance in steps — each time run a sample and only at the end when all complete
and sound run the full one"): from part 4 on, each part is built and run on ONE SAMPLE, a slice from the top down — the
economy, the world, Energy, Information Technology, Health Care, Oil & Gas Equipment & Services, Oil & Gas Refining &
Marketing, Semiconductors, Pharmaceuticals, Managed Health Care and the cyber-security theme — checked and fixed there. The
whole network is run once, at the end, when every part is sound (with `--redo`: what was asked outside the sample before was
dropped, with its events, and those entities are asked again). A part's "done when" (below) holds for the sample until then.

| Part | What | Done when |
|---|---|---|
| 1 | The registry (§2) with every kind's entry; the records and their store (§3); the event log | every entity of today's network is an Entity record, with its parents, under and sources; a write makes an event |
| 2 | Read (§9.1) and the measured series and their past (§5) | every entity has its news and its series' lines for a week |
| 3 | State (§4, §9.3) and the OUTLOOK | every entity has a NOW for the week; the OUTLOOK is built by code |
| 4 | Ask (§6, §9.4) | every entity is asked, from the top down; the rules held by code |
| 5 | Odds (§8, §9.5) and Influences (§7, §9.6) | every open question has odds; every new question its influences, within its reach |
| 6 | Pass, score, call (§10) and Did it happen (§9.2) | the tests of §15 hold; a week runs end to end |
| 7 | One saved week on Luna, beside the live network; then companies on the same steps | Roy compares and decides the switch |
| 8 | Grading (§11); models picked (§12); rules frozen and the forward test started | a start date is written down |
| 9 | The UI (docs/design/network-ui.md) | — |

**What happens to today's code:**
- The live network (`services/situation/`) runs until the switch; then its code, its collections' writers and its design text
  are deleted.
- Kept and moved into the new folder where they already do what this design says: the registry (`entities.js`), the model
  table (`models.js`), the measured moves (`moves.js`), the windows (`horizon.js`), the simulation's sampler.
- The work of steps 3 and 4 of the old plan (the groups' states and questions, `groupState.js`, `ownQuestions.js`,
  `groupWeek.js`, `groupStore.js`, `value.js`, `frame.js`, `records.js`) is replaced by parts 1–6 and deleted then. The groups'
  states already in dev (152) are read once into State records.
- The work of 2026-12-11 after step 4 was set aside in git (`stash` "step5-wrong-shape"): built outside this design. What it
  taught is in §5, §6 and §12.

## 14. The check after each part

Before the next part starts, the part is read against this list and the answer written under the part in §17:
1. Does every step it adds run on any kind, with no step asking which kind it is?
2. Is each mechanism in one place, used by all, with nothing old left beside it?
3. Does the data keep the records' shape (§3) from end to end?
4. Which principles (§1) and which sections of this document does it carry out, and is any of it missing?
5. Are its tests written (§15), and does the whole suite pass?
Results (counts, odds, calls) are NOT judged here. They are judged at part 7, all together.

## 15. Tests

- **Code:** a new kind runs with no change to a step; one event by two routes counts once; nothing sent up came from above; a
  world always ends; an "as today" answer moves nothing; no influence skips a layer; the odds step never reads its own
  entity's OUTLOOK; a question dated outside its window is refused.
- **Stability:** the same week twice gives nearly the same calls.
- **Odds:** against what happened, and against equal odds.
- **Calls:** against the entity's own price, and against the control.

## 16. Open (Roy decides)

Nothing open.

## 17. Built

Each part's check (§14) is written here when it is done.

### Part 1: kinds, records, store, entities (2026-12-11)

- `services/network/kinds.js` — the seven kinds (§2), each one entry of the same shape. The sectors' and indices' facts are
  copied from the old network's `sectors.js` and `market.js`; those copies go with the old network at the switch.
- `services/network/records.js` — the six records (§3), each with its `id` and the rules it is checked by.
- `services/network/store.js` — ONE `save` for every record: checked, written only when new or changed, an event for each
  write; and ONE `read`. Collections `network_*` on dev.
- `services/network/entities.js` — every kind's entities found the same way, parents from the kind, `under` the other way round
  for all; an entity no longer found is ended, never deleted. `scripts/network-entities.mjs` runs it.
- On dev: 584 entities (the economy, the world, 11 sectors, 144 industries recorded once from the live network, 8 themes, 416
  companies, 3 indices); a second refresh changed nothing.

The check:
1. No step asks a kind: `entities.js` and `store.js` read only the kinds' entries; a new kind is an entry.
2. One mechanism each: one store, one way to find and link entities. Nothing old is left beside it; the new code imports nothing
   from the old (only the one-time `--from-live-run` of the script reads the live run).
3. The records' shape: every entity written is an Entity record and passes its check.
4. Carries out §2 (kinds, parents, under, sources, calls), §3 (the six records and the event log), principles 1 and 5, and
   Roy's geopolitics decision. Not yet: the entities' price lines (part 2) and the state prompt file (part 3).
5. Tests: `tests/unit/networkEntities.test.js`, 6.

Found, for part 7 (companies): 25 covered companies have no industry, so nothing above can reach them: 22 have no GICS record
at all (mostly foreign listings: MELI, SHOP, AZN, YPF…) and 3 only a stale one (GOOG, ABR, SHOE). Their industry needs another
source; until then they are entities with no parent.

### Part 2: read, and the measured series (2026-12-11)

- `services/network/series.js` — the catalogue of measured series (26 FRED series, the economy's), each read the same way
  (§5): today's level, its last 12 months, its past over 3 to 18 months since 1985. The old network's `state.data.js` reads its
  series through this file's `pointsOf` now (one transform, not two).
- `services/network/news.js` — ONE news search for every entity: the same message for every kind (what it is, its topics, what
  is under it) and one prompt (`prompts/network_news.md`); code keeps an item only from a URL the searches returned and inside
  the window. The old network's searches (`situation/webNews.js`) call this search now, keeping only their own prompts.
- `services/network/read.js` — step 1 for any set of entities: each its news over its window (from its last state, or 45 days
  back) and its measured series; an entity reads its own series and those above it; every series fetched once.
- `services/network/models.js` — the model table, MOVED here from the old folder (Prometheus, Proteus, the heat and today reads
  use it too, and it outlives the old network); every user imports it from here.
- On dev: the 26 series all measured; five entities read (the economy, the world, Energy, Regional Banks, Cyber security):
  5 to 11 dated, sourced articles each, $0.20. The full news run comes with part 3's first week (the news feeds the state; read
  twice would be paid twice).

The check:
1. No step asks a kind: the news message, the series and the read are the same for every entity; a kind's words come from its
   entry.
2. One mechanism each: one search (the old network's now calls it), one series transform (the old one calls it), one model
   table. The sectors' and indices' facts and the series' labels are still copied in the old folder; they go with it.
3. The records' shape: read stores nothing; what it returns (articles, measures) is what the State record will hold.
4. Carries out §5 and §9 step 1. Added to §5: an entity reads the series above it.
5. Tests: `tests/unit/networkRead.test.js`, 9.

Open, for later: only the economy names series. A sector or an industry with a measure of its own (rig counts, bank margins,
box office) needs a source for it, then one line in the catalogue and one in its sources.

### Part 3: the state and the OUTLOOK (2026-12-11)

- `services/network/state.js` — step 3 for any entity: its NOW written by one prompt for every kind
  (`prompts/network_state.md`) from its last NOW, its news and what was answered; its own measured levels and its moves added by
  code. No news and nothing answered: its last NOW is kept by code (`nothing_new_since`), no model asked. The week runs layer by
  layer from the top; a kind with no NOW (`hasState: false`, the index) is skipped.
- `services/network/outlook.js` — the OUTLOOK, built by code from the records: an entity's open questions with their latest
  odds, and what reaches it. `neighboursOutlook` is the circle guard: the neighbours' outlooks, never its own, and without what
  reaches them from its own questions.
- `services/network/moves.js` — the measured moves (§7a), MOVED here as §13 says and rebuilt on the registry: every entity
  against each parent and each index, its line from its price source (`{ symbol }` its own price, `{ group: true }` the
  equal-weight move of its members, `members` on the kind's entry); against a group it is in, the group without it. Saved to
  `network_moves`. With it: `regression.js` (moved) and `universe.js` (which companies count: common shares, cap and trading,
  moved out of the old company look). The old network measures with this file's formula and uses these rules from here.
  On dev, against the old network's ratios: 989 pairs in both, the middle one the same, 9 in 10 within 0.07.
- `basketOf` in kinds.js: the one rule for which industry a company is in (its parents and the industry's members).
- `entities.js` gained `neighboursOf` (§7): above, below and beside (the same layer sharing a parent, or both with none).
- The noise filter and the article lines moved to `network/news.js`; the old `situation/news.js` uses them from there.
- The State record holds `nothing_new_since` and the `model` that wrote it.
- On dev: the live run's 152 group states read once into State records (`scripts/network-states.mjs --import-groups`); the
  economy, the world and the 11 sectors written by the new step. Every entity of layers 1 and 2 has a NOW for 2026-12-11.

The check:
1. No step asks a kind: one prompt, one message; the kind gives its word and whether it has a NOW.
2. One mechanism each: one news search, one noise filter, one article format, one ratio and one measuring of moves, one rule
   for which companies count; the OUTLOOK is one function.
3. The records' shape: the State record is what the step writes and what `stateLines` gives the next steps; the imported ones
   were made into the same shape.
4. Carries out §4 and §9 step 3. The state does not read the NOW of what is above it (§9's table): what is above reaches it
   through the OUTLOOK and its questions (principle 3).
5. Tests: `tests/unit/networkState.test.js`, 8; `tests/unit/networkMoves.test.js`, 5.

What went wrong on the way: the first `--week` run took every entity with a NOW, companies included, and ran OpenRouter's
credits out after about 400 company searches ($7.31; one company state saved, C_W). The script now runs only the entities named
(`--kinds` or `--codes`), and each state is saved as soon as it is written, so a run that stops keeps what it paid for.
With credits back, every state of layers 1 and 2 was rewritten by the new step and the fixed prompt (the 152 imported ones
too), and given the moves of the new measuring (`--moves`, code only).

### Part 4: ask (2026-12-12)

- `services/network/ask.js` — step 4 for any entity with a NOW this week: its new questions, from one prompt for every kind
  (`prompts/network_ask.md`). It reads its NOW, its measured series and those above it with their past (§5), its own open
  questions, those open ABOVE it (every entity up, so nothing asked higher is asked again) and BESIDE it, what reaches it
  from others' questions (its OUTLOOK), and what is under it. The windows are given as days.
- Code holds the rules it can check (§6): 2 to 4 answers; one "as today" that moves nothing; every moving answer has a size;
  a better and a worse answer, or why one side cannot happen; a date inside the windows, what happens that day
  (`decided_by`), and whether it is SET or ASSESSED — an assessed one is a TIMING question's (two answers: it happens by
  then, or not), its outcome hanging under "it happens" on the same day; not asking whether something rises, falls or beats
  another; no reference of the answer's list (N1, A2) in a question's text; not asked already (the same words); a follow-up
  hangs under a better or worse answer of its own question, answered later (an outcome: on its timing question's day), and
  carries the first question's event (§7); every better or worse answer is followed up or says why not; the four places
  filled by a question in their window whose answer moves it that way (one asked above or beside is taken at its word, its
  reach is mapped in part 5), or quiet with a reason; every entity under it accounted for, by the questions that move it or
  why its own are enough. A broken rule sends the whole answer back once with what was broken; the better answer is kept
  and what is still wrong is a gap.
- The order (§9): each entity after everything above it (`roundsOf` in entities.js): the economy and the world, then the
  sectors, then the industries and themes. Inside a round six at a time, each reading the questions fresh.
- The Question record keeps its driver, today's level, why, the one-sided reason, `date`, `timing`, `decided_by` and each
  answer's `then`. Its check refuses a date outside the windows of the week it was asked (§15).
- **The State record holds what it asked** (`asked`: places, under, gaps, model, run): §3 did not say where the four places
  and "why its own questions are enough" are kept; they say something about the entity that week.
- `services/network/windows.js` — the timeline's months (monthOf); the old windows (183 and 730 days) stay only for the old
  horizon.js, which reads them from here. The
  "beats the market" check is ask.js's (`asksBeating`); the old grow.js reads it from there and keeps asking an index's
  level, which the new network does not (`asksPerformance`).
- The structured call on Luna can ask the provider to hold the answer to its schema (`strict: true`): without it Luna left
  out the fields a rule needs on every sector.
- `scripts/network-ask.mjs` — `--kinds` or `--codes` (named every time), `--redo` (what it asked this week is dropped first,
  with an event), `--apply`; `--show CODE`.

How the prompt was put right, on the sample (Roy, 2026-12-12), each round about $0.20:
1. The first full pass of layers 1 and 2 dated 90% of its questions on a window's last day, put nearly every answer at
   medium, followed up every answer (490 follow-ups for 264 questions, many the same measure a month later) and asked
   industries about one company's news. Stopped; asked again on the sample.
2. Follow-ups only where needed (a different decision, later); questions about the entity as a whole; the day something is
   published or decided. Sizes are left to the model's judgement (Roy: "large is large and medium is medium — let's not
   invent").
3. With every date tied to a scheduled event, the world dropped what has no date (Hormuz, Taiwan). Roy: such an event is
   asked as a timing question and its outcome; a set date is a timing question answered yes for sure.
4. Luna then made timing questions of scheduled data ("will the data be available"). Roy: one rule for all — a timing
   question only when it is not certain the thing happens by then.
The last round: 71 questions on 11 entities, 46 of their own and 25 follow-ups; scheduled things on their days, the world's
risks as timing questions; 4 timing questions still about data that will surely exist (a price on a day, an official
figure) — left as the model's error, they get odds near 1 and their outcome carries the move; 43 gaps, nearly all an answer
that neither has a follow-up nor says why. Sizes: 82 medium, 17 small, 2 large.

The check:
1. No step asks a kind: one prompt, one message, one rule for dates; the kind gives its word and whether it has a value of
   its own (`calls`).
2. One mechanism each: one asking step, one rule set, one place for the windows and for the "beats the market" check.
3. The records' shape: questions are Question records from the step to the store; follow-ups and outcomes point at an
   answer (`after: { question, answer }`) and carry their event.
4. Carries out §6 and §9 step 4. Not checked by code (the prompt says them): that better and worse answers equally far from
   today get the same size; that today sits near the middle of the as-today range; that a range is as wide as the past move;
   whether a date is truly set or assessed.
5. Tests: `tests/unit/networkAsk.test.js`, 11.

Closed (Roy, 2026-12-12: "add starts and lasts"): every moving answer carries `starts` and `lasts` for its effect on its
own entity, as an influence does (§7); code refuses a moving answer without them. Questions asked before stay as they were
(the record checks it on open questions only).

### Part 5: odds and influences (2026-12-12)

Built on the sample (§13):
- `services/network/call.js` — ONE model call for every step: its model from the table, its usage on the house ledger, its
  cost. The state and the asking step moved onto it; the odds and the influences use it.
- `services/network/refs.js` — how a model's answer names what it was shown: "Q1. By 2027…" is Q1; an answer by its key or
  its exact label. Luna wrote whole question texts as references in one run and every odd was lost; now read as meant.
- `services/network/odds.js` + `prompts/network_odds.md` (step 5, §8) — one call per entity over all its open questions: its
  NOW, its measured levels and their past, its neighbours' OUTLOOK, never its own. Base rate first (from the measured past's
  five numbers where measured), then the week. A follow-up shows the chain it hangs under and assumes it. Code holds one
  chance per answer, adding to 1 (a sum within 0.05 is scaled), a base rate, every question priced; asked again once;
  `runsFor('odds')` runs agreed by the median of each answer. Run from the top down (`roundsOf`).
- `services/network/influence.js` + `prompts/network_influence.md` (step 6, §7) — one call per entity: from a non-as-today
  answer of its own questions to a neighbour's value (direction, size, starts, lasts) or to an answer of its own or a
  neighbour's open question (a shift, -1 to 1). Code holds the reach: only neighbours, never itself, never from as today,
  never past a layer; each carries its event. Runs agreed: kept when `neededOf` maps name it. Its id is where it goes from
  and to, so mapping again replaces it; one no longer named is ENDED, kept; the OUTLOOK leaves ended ones out.
- `scripts/network-odds.mjs` — `--odds` / `--influences` on `--codes` or `--kinds`, `--redo`, `--apply`; `--show CODE`.

On the sample (Luna): 76 questions, all priced ($0.03 a pass). Influences: the first map sent 303 of 414 value influences
down a layer, mostly "the industry weaker, so each company weaker", which the measured ratio already carries; the rule above
(down a layer, by what is measured) took it to the economy and the world reaching every sector they move (no ratio there),
sectors reaching only the industries hit in their own way (Energy 8, E&P "beyond the sector-wide move"), and industries
reaching their companies, which have no measured link until part 7 writes their States. Last map: 475 influences (373 to a
value, 102 to another question's answer: GDP with payrolls, inflation with the 10-year), $0.07; 329 ended over the three maps.

The check:
1. No step asks a kind: one prompt and one message each; the down-layer rule reads the measured links, not the kind.
2. One mechanism each: one model call (`call.js`), one reading of references (`refs.js`), one odds step, one influence step;
   the old network's odds and influence steps are untouched and go at the switch.
3. The records' shape: Odds and Influence records from the step to the store; the influence's end is a field, not a delete.
4. Carries out §7, §8, §9 steps 5–6. Not yet: the ORDER of §9 (steps 1–6 for a layer before the next layer's) — each step
   runs from the top down on its own; the week's runner that runs them layer by layer is part 6 ("a week runs end to end").
   On the sample the odds were passed again after the influences, so they see what reaches them. Step 6 maps every open
   question of an entity weekly; mapping only "new, or whose odds or NOW changed" belongs to the daily look (§9 When).
5. Tests: `tests/unit/networkOdds.test.js`, 8; answer timing in `networkAsk.test.js` and `networkEntities.test.js`. The whole
   suite: 5,698 pass.

### Part 6: the pass, the score, the call, did it happen, the week (2026-12-12)

Built on the sample (§13):
- `services/network/score.js` (steps 7–8, §10) — the simulation: 5,000 worlds, seeded (the generator moved from the old
  sampler, which reads it from here now). In a world each open question with odds is drawn; a follow-up only when what it hangs
  under was; a link moves its target's chance when its source is drawn first, shifted so that over all worlds the target keeps
  its odds. The draws are ordered by what follow-ups hang under, then by links where a loop does not stop it (a loop is broken
  at the earliest date: 7 of 102 links in the sample sit in loops and act one way), then by date. The moves: own answers and
  influences, then each parent's move × the ratio on the entity's State, from the top down. One event once per entity,
  across BOTH windows: its own question, then a direct influence, then a parent's move (two parents carrying one event: the
  larger counts). An effect counts in the window it starts in: its answer's day + `starts` (now 0, months 90, next_year 365
  days). The score per window: the chance of rising and of falling by at least small, medium and large (1, 2, 3); the call
  by §10; the expected move and the events that move it most. Saved on the State (`scored`); an entity with no State this
  week (a company, until part 7) is scored but not saved.
- `services/network/answered.js` + `prompts/network_answer.md` (step 2, §9) — each entity's open questions against the
  week's news and its measured levels: a due one answered when the material shows it, one not due only when it settled early,
  a due timing question that did not happen answered "not by then". Two calls must give the same answer, else it stays open.
  An answer drops the follow-ups under its other answers (and theirs). Checked only where there is news or a due question.
- `services/network/week.js` — §9's order: for each round from the top, read → did it happen → NOW → ask → odds → influences;
  then the score once. The state step takes the read from it (one read for steps 2 and 3).
- Influences from a question no longer open (answered, dropped, asked again) are ended when its entity is mapped (found on
  the end-to-end run: a re-ask had left 475 of them live; the score skipped them, the store carried them).
- `scripts/network-week.mjs` — the week (`--codes`, `--redo`, `--apply`), the score alone (`--score`), `--show CODE`.

On the sample: the score alone, over part 5's network: 182 entities scored (161 with a State), 32 calls. The whole week end to
end (`--redo`): every round in order, nothing failed, $0.71; the fresh questions were fewer (62; Information Technology asked
2 of its own) and the calls went to 0, then 4 after the influences were mapped again. Not judged here (§14) — but it is §15's
stability test failing, and on dev every step runs ONCE (`runsFor` under the test model): the odds' median of three and the
influences' two-must-agree are off. In a normal week questions stay open across weeks; a re-ask of the same week is the
worst case.

The check:
1. No step asks a kind: the score reads `calls` and `layer` from the kind's entry (the economy and the world make no call;
   the index has no layer); the parent route reads the ratios on the State, whatever the kind.
2. One mechanism each: one simulation, one answering step, one runner that only orders the steps; the generator moved, not
   copied; the old sampler stays with the old network until the switch.
3. The records' shape: questions answered and dropped are Question records (`answered`, `dropped`); the score is a field
   of the State, like what was asked and mapped.
4. Carries out §9 (steps 2, 7, 8 and the order), §10, §15's code tests. Not done, or differently:
   - §5 and §9: a question about a measured series is answered by CODE. Built: a model, checked twice, for every question —
     a question does not say which series and which numbers its answers mean, so code cannot read it. For code, the asking
     step would have to give each such question its series and each answer its range (for Roy).
   - The indices are scored "as an output" (§10): nothing reaches them (they are no one's neighbour and have no ratio from
     below), so they are not scored yet (for Roy: their move from the sectors' — weighted how?).
   - `lasts` is kept on every effect but the score does not use it: an effect counts in the window it starts in (§10).
   - The ratio's `fit` is not used: a parent's move passes by the ratio alone.
   - The daily look (§9 When) is not built: the week runs whole.
5. Tests: `tests/unit/networkScore.test.js`, 10 (as today moves nothing; the ratio and the windows; one event by two routes
   once; nothing sent up comes back; follow-ups and links; a world always ends; the call and a fixed seed; the saved score;
   did it happen; the week's order); the whole suite: 5,708 pass.

Stability on the sample, same questions, full runs on (`NETWORK_FULL_RUNS=1`: odds the median of 3, influences 2 maps that
must agree), 161 scores × 2 windows:
| Re-run | Chances moved: half by at most / 1 in 10 by over | Calls |
|---|---|---|
| odds and influences | 3 points / 16 | 2 → 0 (Energy far: win 71%, lose 17% → 35%, 48%) |
| odds alone | 1 point / 5 | 0 → 13 |
| influences alone | 5 points / 14 | 13 → 0 |
The odds hold; the influence map does not. And many scores sit at the call's edge, so a move of a point or two makes or
breaks a call.

The influence step reworked (Roy: "go through influence prompt and rules"; 2026-12-12). What was wrong, and what it is now:
1. A free list: what the model did not think of was simply absent. Now a VERDICT for every question and every neighbour with
   a value, each a required field of a schema built for the entity (none is a verdict: an empty list).
2. "Really carries" was no test. Now ONE MEASURE: an answer reaches a neighbour when its effect there is at least small on
   the size scale; the size is that judgement.
3. "Its own way" against a ratio it could not see. Now the message shows what the ratio carries down, size by size; code
   refuses an influence down a ratio that only repeats it.
4. Each answer judged alone. Now answers equally far from today reach a neighbour the opposite ways at one size, or say why
   not (`one_sided`); code holds it.
5. Links both ways, in loops. Now only to a question decided LATER, by at least 0.1, and never from "as today" (the schema
   names only the answers that are not).
6. Influences to the economy and the world moved nothing. Now a value influence only to a neighbour with a value (its
   kind's `calls` and layer).
7. The shift's meaning: the prompt says "the change in its chance if this happens"; the simulation now applies that, and
   the opposite way by as much as keeps the target's odds.
8. Maps agreed by "both must name it" made borderline influences flip (one named in 60% of maps survives 36% of passes).
   Now three maps (`influence` in the model table; the old network's `influences` line is untouched), each verdict the
   MIDDLE of the three, a map that did not name it counting as nothing.

Mapped twice, same input: Energy 25% → 75% of influences in both maps (28 of 30 with the same direction, size and start);
the world 57% either way, its maps now covering every sector. The sample's scores over two whole passes (three maps each):
half moved by at most 8 points — but the second pass lost maps to an exhausted model account (402 at OpenRouter). Run
again with the account topped up (two whole passes, three maps each, $0.33): the SAMPLE's 9 scored entities — those with
their own questions this week — moved by 2.8 points at the middle, 6.6 at the 90th, and no call changed. The other 152
(industries and themes whose questions were dropped for the sample, and companies) moved by 7.4 / 19 points and 20 changed a
call: with no question of their own, all they have is what reaches them, borderline verdict by borderline verdict. They are
not what the full run will be: there every one asks its own. Health Care's near window comes only from the
economy's and the world's influences (its one question is far): what reaches a sector from above decides its near score.

Step 6 maps only what changed (§9: "new questions, and those whose odds or NOW changed"; Roy: "is it helping — if so, build
it", 2026-12-12). A question is mapped again when it is new, when the odds of one of its answers moved 10 points or more
since it was mapped, or — all of an entity's questions — when its neighbours changed; the others keep their influences. The
reading of "NOW changed": every NOW is written again each week, so taken literally it would map everything weekly; what in
the NOW matters to a question moves its odds (the odds step reads the NOW), so the odds stand for it. What was mapped is
kept on the State (`mapped.questions`: each question's odds when its influences were drawn; `mapped.neighbours`). A question
not mapped this time is a link target (T..) for those that are. Not yet: a link from an old question to a NEW later one is
not drawn (a link is mapped from its source).

QA / code review of parts 1–6 (2026-12-12; Roy: "fix all"). Eleven findings, each fixed with a test:
1. A round was mapped before the round under it wrote its NOW, so a sector saw no measured ratio for its industries: the
   influence step (and the score) now read each entity's LATEST measured ratios.
2. `redo` dropped an entity's questions before asking again; a failed call left it with none. Now the old are dropped and
   the new saved in one write, only once the new are in.
3. One malformed answer day threw the whole week after the calls were paid: one day check for every step (records.isDay),
   and a refused save is a failure, as in every other step.
4. An outcome question whose timing question was answered "it happens" was never drawn: the score now treats it as a root
   (score.liveQuestions).
5. With a map failed, one map's verdict of two kept an influence: the middle is now taken over the maps ASKED FOR.
6. An answer recorded a week after the day it happened never reached a NOW: an answer now carries the week it was recorded.
7. A question past its day and still open counted nowhere: its effects count from the day after the week.
8. A follow-up asked this week under an answer that did not come was not dropped: settling reads every open question.
9. The reference check refused TSMC's N2 and Apple's A18: only a token naming an item of the lists, and not a name in the
   entity's material, is a reference.
10. "Trail the Consumer Price Index" was refused as beating the market: a benchmark is the S&P, Nasdaq, Dow, Russell, SPY,
    QQQ or the market, not the word "index" (the old network's asking reads the same rule).
11. A strict schema a provider refuses (too many fields or enum values) is asked once more not strict; each step's own
    check still reads every field.
CODE_MAP.md has the network's section.

Influences reason first (Roy: "the problematic mapping was made without reasoning", 2026-12-12). Week two's map turned
Russia sanctions → Energy around (wider sanctions down) with a reason that named no direction ("can affect energy trade"),
like every reason, right or wrong. Not reproduced since (22 maps, high or xhigh effort, alone or in the world's whole call,
with the re-asks: all right); effort is not the lever. Now each question's CHANNELS come first — what each answer changes
first, a measurable thing and which way, the chain with its direction — and every effect names the channel it travels
through. Code refuses an effect through no channel, a channel that opposite answers move the same way, an effect that goes
one way along its channel for one answer and the other for another, and an effect through a channel another question
decided later asks (a link to it instead). Six hard cases, 3 maps each, before → after: the same directions (all right
before too), sizes steadier, every reason a chain with its direction; the 10-year → Financials is no longer forced (two of
three maps found no channel of its own, so the middle drops it — honest for an effect that goes both ways); +34% cost.

Week two again (2026-12-12, one day of news; Roy: "I prefer to proceed"), with three changes:
1. Each map's verdicts are kept as they came, beside the agreed ones (State `mapped.maps`), so a verdict that turns can be
   traced to the maps behind it.
2. ONLY WHAT IS NEW (§6): after its first week, an entity's new question names its reason — the day of an item of its NOW
   that came since it was last asked, or an empty place (a side and window none of its open questions fills); code checks
   both (ask.whyNew). Follow-ups need none. The message says when it was last asked.
3. Through a channel a later question asks: the direct effect is left out only when the answer also LINKS to that question
   (else it counted twice); without the link it stands. (First built as a refusal: Luna marked "Q1 2027 GDP" as asked by
   "Q3 2028 GDP" and 20 good effects were lost; the prompt now says the same thing over the same time.)
Result on the sample: 4 new questions (28 before), 813 influences with no rule left broken, $1.16 in all. Against week one,
the 9 scored entities moved 0–11 points in most windows (Energy far 53/35 → 48/38; before, 21/69). Left open: Health Care's
near window is one new question (the Medicare physician payment fix signed by 2027-03-30, ~99% likely, up small), so its
near score is that one event at 99/0 — an entity whose near places are thin; 35202010 and 35102030 have nothing near at all.

**The timeline replaces NEAR / FAR (2026-12-12).** Health Care's thin near window showed the cause: 27 influences reached it, all
`starts: months`, so each counted 90 days after its answer — past the near window — and its near score was one question.
The score counted a VALUE effect from when the BUSINESS effect starts, against [Roy]'s earlier "the move is on the day". [Roy]
then dropped the division itself ("we have the timings — we don't need this division") and the cap ("even if the odds are low
at the beginning — they can get strong in time or disappear"). Built: windows.monthOf; the score as a timeline of months
(simulate, readingAt), each answer on its day; the State's `scored.months`; the asking with two places (win, lose), no date
limit, and a `gap: <day>` reason; tests moved (88 network tests pass).
Two fixes found running the sample on it: a step before scoring that rewrites a State (asking, mapping) clears its score,
which step 8 writes again (the old near / far score failed the record's check); and the mapping step no longer skips an
entity already mapped this week: toMap decides, so a question asked after the map is mapped, and an entity with nothing new
costs no call and writes nothing. The sample on the timeline (2026-12-12, $0.17): 9 entities asked again under the new prompt
(3 new questions, the 62 of week one kept), 7 questions mapped and 60 kept, 61 entities scored. Health Care is now read at
every month: up small by January and March (the physician payment fix), flat from June; its industries, empty near before,
show what is decided by each month.

**Companies on the sample (Part 7 begun, 2026-12-12).** [Roy]: "Let's do samples until we see all is ok" — no full run until
every sample is sound. Five companies (SLB, VLO, NVDA, LLY, CRWD) through the whole week on the same steps: $0.40, about
$0.08 a company; their measured ratios were in place. Their questions are their own (results on set days; deals and
lawsuits as a timing question and its outcome). Found and fixed:
1. A COMPANY'S NEXT RESULTS: one question, its own or asked above, is answered on the day its earnings calendar gives
   (ask.nextResults, FMP `/earnings`; none known, nothing required). SLB had nothing in its first six months.
2. AN EVENT ASKED ABOVE IS NEVER ASKED AGAIN, not with another date (CRWD asked the theme's Zscaler deal again: counted twice).
3. A SEASON'S PACE: a June question's as today is a usual June, not this week's winter pace (refining's June stocks against
   December builds, 74% "better"). Prompt only; refining asked again took the same season — but its Q1 margin question then
   compared Q1 with Q3, so the rule alone does not hold it.
4. CENTRING (§6: as today near the middle; [Roy]'s pace): after the odds, an entity's own range question (not timing, not a
   follow-up) whose better or worse answer is priced over half is dropped with its follow-ups and the entity asked again
   once, told why, then priced (ask.offCentre, askWeek `recentre`, in runWeek between odds and influences). On the sample
   5 of 44 were off: capital goods orders, CRWD cloud ARR, Russia sanctions (their pace is to widen), NVIDIA at GTC, and
   LLY's ASH data — all came back centred. The last is a one-off readout: centred, "good, as expected" moves nothing,
   against the full-effect rule for an expected event; [Roy]'s call.
5. Mapping in batches: NVIDIA's 16 questions ran past the call's 64k output, and the reply with no usage crashed the step
   (call.js now skips it; a failed map names its runs' errors). influence.mapInBatches maps 8 at a time, the rest link targets.
Seen, not changed: with the up moves centred, the far end of most timelines leans down (IT by 2028: win 34 / lose 61) —
risks are asked as events, normal growth is as today and counts nothing.
[Roy] then decided both open points: "good as expected should move" — each question now says whether it asks a MEASURE or
an EVENT (`asks`, code-checked; a timing question is an event); only a measure is centred, and an event's as today is the
outcome that changes nothing. And the far-end lean: "that's a correction Prometheus and Proteus will do" — the network
leaves it. LLY and NVDA asked again under it ($0.10): the ASH readouts (56% up small), GTC (52% up small) and the
retatrutide approval (76% up medium) move again; their measures stayed centred, none off after pricing.

**The settings (2026-12-12).** [Roy]: "for the dev we will go only for upsides … company layer and questions will be only
from industries or themes with up calls … above 60% or above 40 diff … parameters I can change when budget will grow".
Built: policy.js (NETWORK_CALL_AT 0.6, NETWORK_CALL_LEAD 0.4, NETWORK_CALL_RULE or, NETWORK_COMPANY_GATE up,
NETWORK_COMPANY_GATE_MONTHS 12); score.callOf reads it; runWeek scores the layers above (code, free) before a gated round and
runs a company only under a parent with a call on a gated side by that month (the registry's `gated`; `reports` for the
results question, so no step names a kind). On the sample re-scored: 20 calls (13 under AND); Health Care and Pharmaceuticals
are up small from January, so 2 of 416 companies would run (LLY, PFE).

**Part 8: grading and the forward test (2026-12-13).** [Roy]: "Step 7 – I want the new network any way. Step 8 – let's do it.
Model picking and reasoning effort is done. After that – before UI – we will go over Prometheus, Proteus, Mentor, Atlas."
Built: grade.js (odds rows: the odds a question had the last week before its answer, only from a frozen week; call rows: each
called month of a frozen week once its day has come, its own price line from the week to that day, right when it moved the
call's way, SPY beside; `gradeDue` writes both, each row once); control.js (one call per called entity of a frozen week:
the chance its price is higher on each called day, with only its name and what it is; its call by score.callOf; kept on the
State); the freeze (windows.FORWARD_FROM 2026-12-18, refuseRedo in every step, the store refuses a changed final score or
control, scoreWeek keeps a final score; the gate's mid-run score is not final). moves.readLines is the one reading of the
price lines for the moves and the grades; grades.putCallRows the one writer of call rows that never grades twice. runWeek
runs the control and grades after its final score; `network-week.mjs --grade` grades alone (free). First grades come when
the first calls fall due (January 2027). Models: unchanged, Luna high (§12 done).

**2026-12-13 — the trade layer reads the network (Roy: "the questions come out from the company going into the trade
state").** network/company.js is the one reading of a company for the layers below: its entity, parents, State, own open
questions, every answer reaching it (its parents' moving answers carried by the ratio, and the influences to it), each
question as a node with its chance through what it hangs under, and its timeline. Prometheus reads it (his input, his
find_question, his re-judging), writes a question he needs as an ordinary question on the company's entity (by_writer
prometheus, his odds the first price, the next weekly run prices it again), and takes his queue from the network's gate.
The S&P he compares against stays on the old network until the indices are decided. Details: prometheus-company-layer.md §12.

- **2026-12-13 — Proteus on the new network** (proteus-setup-layer.md §9): his questions stay on the setup, tied one
  way to the new network's answers by its link rule; the report's question matched within 3 days (the network's results
  day is FMP's, his report Finnhub's); his calibration ended. Dry run (VKTX): a short setup resting on his reaction to the
  February report, tied to the company's cash question, $0.002.
- **2026-12-13 — the combined setup** (proteus-setup-layer.md §10): where a trade's horizons have setups on one side, code
  builds one plan beside them — each horizon a part with its own stop, target and end, equal risk, a shared entry when
  close; graded as one more horizon.
- **2026-12-13 — the wiring for the switch** (Roy: "Step 7 – I want the new network any way"). The weekly job
  (network/schedule.js, its own loop; NETWORK_WEEKLY, on in dev's .env for the first frozen week, Friday 2026-12-18
  22:30 UTC); a whole weekly run brings the entities up to date first (refreshEntities). Heating / cooling and Axl's reads
  (network/story.js) on the new network; get_situation removed. The Forecast mode kept (Roy: "the analysis build mode … I
  want to keep it") and moved: a question checked against the open questions by one model call, a new one built as a
  draft (framed by the asking rules, priced, mapped, previewed) and saved on Confirm (network/userQuestion.js); a company
  through the pick; a group the network does not follow made a theme and run once. Prometheus, Proteus, For Today and its
  delivery on their own loop (monitoring/houseLayers; HOUSE_LAYERS, unset = the old two switches). The shared pieces out
  of the old folder into services/house/: the reader rule (now covering network_*: prod reads the new network from dev,
  read-only; a confirmed question and a pick written to the source by name), grades, calibration, the weekly company
  facts (on the house's loop), themes, dates. Left on the old network: Prometheus's S&P odds (the indices, still to
  decide — blocks the switch) and Atlas's book view (his session). Goes with it: the event register, the old news
  intake, the group stories, the old explorer tools.
- **NEAR / FAR BACK (Roy, 2026-12-13 — "we should go back to near / far, it makes things easier"; the rule sharpened over
  the same discussion).** The score keeps its monthly timeline (Prometheus reads it at his horizons) and adds two windows
  per entity: its clock starts at its FIRST EFFECT (the earliest month any of its effects, or its parents', starts — not
  today); NEAR = what acts in its first 6 months (swing), FAR = what acts after, to 24 months from the week (long term);
  an effect counts ONLY WHILE IT ACTS — each answer's / influence's `starts` (now · ~3 months · next year) and `lasts`
  (weeks ≈ 1 month · quarters ≈ 3 · years = to the end), all settings in policy.js. Nothing acting = null, "not clear".
  The near / far calls are what the gate opens companies on (NETWORK_COMPANY_GATE_WINDOWS), what Prometheus's queue ranks,
  what the control asks and what is graded (at each window's end). The UI shows two charts a week per entity, Near / Far
  on the map, Swing / Long term lists (network-ui.md 1, 11). §10's "one dated timeline, no near / far" holds for the
  monthly timeline only. When to go in is Proteus's — the timing step is next.
- **2026-12-14 — the sectors' own view and the economy's normal range** (Roy: "keep it"). The down lean (week 2026-12-12: 5 up / 42
  down near, 7 / 62 far) was not "as today" in general: the questions were balanced, but a sector's forecast was only 1–24% its
  own questions, the rest sent in, mostly by the US economy, whose measures were set on today's (strong) pace, so a return to
  normal counted as a medium drop, sent to every sector and passed to every industry. Two settings (policy.js): a sector keeps
  at least `NETWORK_SECTOR_MIN_OWN=8` questions of its own business (refused below it; `because: "own view"` may add them);
  the economy's measures are set on their NORMAL range (`NETWORK_ECONOMY_NORMAL=on`). Re-asked the economy and the 11 sectors
  on dev: 6 / 9 near, 6 / 26 far; groups with an up call 8, a down call 31. Backup before: backups/network-before-economy-normal-2026-12-14.json.
  Next (Roy): the company gate will be made more sophisticated.
- **2026-12-14 — the finder** (services/network/finder.js; Roy: "finds things that can emerge, finds big events that might
  happen (openai ipo) … when finder finds something he goes for it … build it in a way that we can add areas"). At the start
  of a whole run, before the refresh: AREAS `themes` (the theme finder, moved from the old network's watch; live at once when
  reasonable, so the refresh adds it and the week asks it) and `possibilities` (seven focused search passes: listings, deals,
  rulings, trade, conflicts, launches, credit → `possibility` records, set or assessed, naming the entities they move). The
  entity a possibility moves most in the highest layer is the one to ask it (a timing question and its outcome, or one
  question on a set day; `because: "finder: …"`) or says why not; the others see it and use that question. Dry run on dev:
  12 found, OpenAI IPO among them, $0.34.
- **2026-12-14 — the weekly stories and the warnings** (Roy: "each entity in the old network had a story including the macro
  and geopolitics … there were warnings against a possible crisis or a possible very positive move"). STORIES
  (services/network/stories.js): once a whole run is scored, one short call per entity writes its paragraph — the bottom
  line near / far, why (its own drivers, the economy and the world among them), any warning, what to watch — saved on its
  State, on its page and in Axl's text; a company the house trades keeps Prometheus's story. WARNINGS (warnings.js, code):
  a window's chance of a LARGE move at 50% or more, or up 15 points since the last closed week from 35%; with the questions
  carrying it. The old network's 25% does not carry over: "large" here is a sum of many effects, reached in a quarter of all
  windows (at 25% almost every entity warned; at 50% 29 of 406 windows on 2026-12-12 — Financials, Real Estate and banks far
  down, Automobiles near down, the satellite-broadband names up).
  THE ECONOMY'S AND THE WORLD'S STORY (Roy: "in the old network we had the economy story. I want it."): they have no
  forecast of their own, so theirs is written from their NOW, their open questions with odds by the day decided, and what
  they push on each sector (each live influence of their answers: chance × size, added up), with the sectors' warnings. On
  their pages (no odds chart there) and at the top of the Forecast view's map, the house's weekly read.
- **2026-12-14 — the indices** (Roy: "the indices will have their state — the output of sectors and economy; they will have
  their questions; their trade assessed by Prometheus and their setup by Proteus … on the level of industries, straight to
  Prometheus"). Four: the S&P 500, Nasdaq-100, Russell 2000 and the Dow (DIA). An index's parents are its sectors and its
  parent route their weights — its fund's look-through sector weights from FMP (kinds.fundWeights, refreshed with the
  entities; a failed read keeps the recorded ones) — so its move is its sectors' moves, weighted: the economy and the world
  reach it through them. It has a NOW and questions of its own, only what no sector sees (concentration, index events, rules
  on index funds); it is read with the industries (layer 2), after its sectors; it sends nothing and is no one's neighbour
  and under no one (it is still an output). Prometheus's S&P bar now reads the new network's M_SPY (state.spyHead) — the
  old network's head is no longer read by him. Not yet: Prometheus's and Proteus's trades on the indices (how an index's
  target is priced is open). First run on dev (2026-12-12): no index call; S&P near up 41% / down 29%, far 36 / 34.
  THE INDICES TRADED (same day): Prometheus gets every index the network scored that week, ungated, first in his queue
  (layer.planNames), and trades its fund (SPY, QQQ, IWM, DIA). It is priced like a company, a P/E × forward EPS: the fund's
  forward EPS is its price × its members' forward earnings yield (network/indexEarnings.js) — the members APPROXIMATED from
  our own data (Roy: "approximate from our own data … when we make money we will have the full FMP plan"; the member lists
  and fund holdings are a paid FMP tier): the S&P the 500 largest US commons by cap, the Nasdaq-100 the 100 largest on Nasdaq
  outside finance (its foreign members missed), the Russell 2000 ranks 1,001-3,000, the Dow its 30 by name (as known
  2026-12-14), weighted by price; earnings the engine's analyst snapshots, next twelve months. Coverage on dev: 99.9 / 100 /
  95.6 / 100%. Its verdict is judged against itself (Roy: "compare them to themselves" — pricing.marketWindow `self`: up at
  60%+, likelier than down, a target above today's). Proteus sets it up as any trade. Its page is the fund's company page
  (the map's market tiles open it). Dry run on SPY: HOLD on two horizons, PT about $703 and $712, $0.01.
  THE OLD NETWORK SWITCHED OFF (Roy, 2026-12-14: "it creates confusion and I cannot judge the new network this way"):
  SITUATION_NETWORK and SITUATION_COMPANY false in .env (its loop stops; its data stays); the house layers (Prometheus,
  Proteus, For Today) on their own switch, HOUSE_LAYERS=true. Prometheus re-judged on the new network every live name it
  reads (40 companies + the 4 index funds). The Forecast view's "The view" (the economy's and world's reads, the week's
  calls and warnings) and "Covered" (every live trade's horizons) read network/houseRead.js; /api/forecast's old /lists,
  /industries/:code and /note are gone. Axl's company read finds an index fund's index; Themis pauses a tranche on the new
  crisis warnings; get_situation's dead code is deleted. FOR TODAY IS PLUG-IN: any entity read that week with a traded
  symbol (facts.symbol) and a live setup, its call found on whatever kind the view shows. STILL ON THE OLD DATA (their own
  sessions): Mentor (desk, mentorPicks, bookTiming) and Atlas (houseBook, allocationChecks, portfolioChat, the scorecard,
  get_forecast's book view) — frozen at the old network's last run until they move; the old board (/api/situation).
  PHOTOS, PLUG-IN (Roy, 2026-12-14: "when there's a new card it will come with a suitable img … plug and play"):
  services/media/photos.js gives any subject a photo — the model's search phrase, Pixabay's top hits, the model's choice
  among them by their tags (a wrong photo is worse than none: "chips" brought French fries), never one another subject
  has; kept in situation_photos with its credit. A kind opts in with `photo: true` (kinds.js); the weekly run fills any
  entity without one after the refresh (not awaited). The map's tiles: the hand-picked file, else the stored photo, else
  plain. Pixabay's image server refuses bursts (429): a pause of 6 s between photos.
  ONE SYMBOL, ONE ENTITY (2026-12-14): network/company.entityCode — an index fund is its index (QQQ → M_QQQ), any other a
  company — the one place a traded symbol becomes a code (Prometheus's questions failed on C_QQQ). FOR TODAY FOLLOWS ITS
  INPUTS (Roy: "is it a plaster fix or a core fix?" — RBLX and CNK stayed picked after their trades turned HOLD): the list
  keeps a fingerprint of the trades and setups it is made from (today/gather.inputsOf); the daily loop re-makes it when it
  changes (≥ 30 min apart, after Proteus's redraws, until the US close, ≤ 12 a day); a dropped pick sends one follow-up
  card (today_list_update) to whoever had the day's; until the re-make, a changed pick reads "under review".
  PROMETHEUS PRICES ANSWERS, CODE PRICES THE WORLDS (Roy, 2026-12-14, on NVIDIA's three horizons at one 75%: "it depends on
  the relation between answers — and/or/nor — and on what happens if one happens and the other doesn't"):
  prometheus-world-pricing.md. He writes each answer's effect on the value; his trade is priced on the network's own worlds
  (score.drawPlanOf + drawWorld, shared), so the paths' chances are counted, not his.
