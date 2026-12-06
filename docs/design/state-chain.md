# The state chain: from the world to the position (2026-12-04)

Status: CONCEPT — agreed with Roy in conversation on 2026-12-03/04; nothing built. His calls are
in §9. This doc is the
concept only; each layer gets its own build doc when it is picked up. Existing pieces it stands on are named in §8.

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

## 10. What exists to build on

- The network and its company layer: `services/situation/*` (questions, odds, mapping, contract, company parts, stories).
- Prometheus's grades: `situation_prometheus_trade_grades` (his horizons vs SPY, targets reached; prometheus/grading.js).
- The measured profile: `services/stockProfile.*`, `stock_profiles` (Proteus v2 — σ on three scales).
- Mentor's build lane and Talos's per-candle monitor (talos-per-candle.md); the stop in code.
- Atlas's view of the book on the network (atlas-on-network.md) — the nearest thing to the book layer today.
