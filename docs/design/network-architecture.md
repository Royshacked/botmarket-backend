# The network's architecture: one shape for every layer (2026-12-11)

Status: steps 1 to 3 of §9 BUILT 2026-12-11 (§13); the rest is DESIGN. The rules in force are still `situation-network-current.md`. The principles (§1)
are Roy's, 2026-12-11, and so are the four decisions of §11; the rest is the proposal that follows from them.
When a step of §9 ships, its rows move to `situation-network-current.md`.

Why: the review of 2026-12-11 found that industries have no state of their own, that "win" means one thing in the mapping
and the grading and another on screen, and that each layer is its own code, so a new aspect means changing many files.

## 1. The principles (Roy)

1. **The layers:** macro + geopolitics + sectors → industries / sub-industries / themes → companies → trades → setups.
2. **Each layer has a state.**
3. **A state is influenced** by the questions above it, or by its own possible futures.
4. **A win, for now, in every contract:** above 60%, and more than 40 points between win and lose. The odds are the
   chance the entity's value rises compared to ITSELF, never against an average or a parent.
5. **Plug and play:** a new aspect is added with as little change as possible.
6. **A question's possible results can influence** other chains in the same layer, the state they came from, the next
   layer's states, and the layers above.

Still standing from before: the indices are an output, never an input; nothing is argued from "priced in"; no limits
while developing, only guards that log.

## 2. The building blocks

Four records, the same for every network layer. Trades and setups keep their own records (`prometheus-company-layer.md`,
`proteus-setup-layer.md`) and read the company's state.

| Record | Holds |
|---|---|
| **Entity** | code, name, kind, layer, parents, its sources, how it is graded |
| **State** | the entity, a date, the NOW and the OUTLOOK (§3) |
| **Question** | the entity it belongs to, today's level, its possible results with odds and which one means "as today", its date, the result it hangs under (if any) |
| **Influence** | from one possible result → to a question's result or to an entity; direction, size, when it starts, how long it lasts, why, and the event it began with |

Everything that changes one of them is written to an **event log**: what changed, when, why, and the run and model that
did it. The log answers "why did this call change?" and lets a past run be replayed.

## 3. The state: now and outlook

- **NOW** — what is true today, dated and sourced. Only something that HAPPENED changes it.
- **OUTLOOK** — what could happen: the entity's open questions and the influences that reach it, with their odds. Code
  puts it together; no model writes it. It changes whenever an odds changes, here or in a layer that reaches it.

Example: "the Fed hikes, 62%" sits in the banks' outlook. When the Fed hikes, it moves to their NOW, and the next run can
ask new questions from there.

**An industry's state** is the new piece. It is short and answers three things: what is happening now, what decides this
industry, what is undecided. "Nothing open now" is a valid answer, with its reason.

**The circle guard.** The rule today is that the description carries no odds, so the model never reads its own numbers
back as evidence. It stays: the step that sets an entity's odds reads its NOW and the outlook of OTHERS, never its own.

## 4. How influence moves

1. **Both ways, one layer at a time.** Down: macro and sectors → industries and themes → companies. Up: the same in
   reverse. Sideways inside a layer. **No layer is skipped** (Roy): macro reaches a company through its industry or
   theme. A company exposed in its own way (an exporter to a tariff) has that in its own state, as its own question.
   Today macro questions are also mapped straight onto companies; that ends at step 6 of §9.
2. **No echo.** What a layer sends up never includes what it received from above. Without this, macro moves
   semiconductors, they move Nvidia, and Nvidia sends the same news back as if it were new.
3. **One event counts once per entity.** Every influence carries the event it began with. If one event reaches an entity
   by several routes, only the most direct one counts.
4. **One pass up, one pass down, then stop.** A new state starts new questions in the NEXT run, never in the same one.
5. **The move counts, not the level** (as today, `propagate.js`): an odds already set with a source in view moves only by
   what changed since.
6. **Output-only entities** (the S&P 500, Nasdaq-100, Russell 2000) receive influences and send none.

### 4a. The move of the layer above (Roy, 2026-12-11)

The sector's move goes into the industry's state, and the industry's move into the company's. **A call is never passed
down; a move is.** It is ONE input of the state, beside the entity's own questions: those are asked exactly as before, and
the two together change what the state is predicted to be. An index is a fact about an entity ("moves 1.5% when the S&P
moves 1%"), never an influence.

**How much** is measured by code (`moves.js`): each entity's daily moves against the others' → a ratio, and how much of its
moves that explains. One service; a new kind is one entry in the registry and its price line; a new theme needs nothing.

Measured 2026-12-11: an industry explains about a third of a typical company's daily moves, a sector about half of an
industry's. The rest is the entity's own, which is what its own questions are for. Tested on 2,348 companies, the ratio of
the first 7 months against the next 7: 34% of the moves explained, against 30% when every ratio is taken as 1.

Open (Roy, 2026-12-11: "leave it for now"): the industry lines count every company the same, so the largest companies follow theirs loosely (Nvidia
0.56, Apple 0.18).

## 5. Odds, calls and grading

- **The score** stays a simulation: in each simulated world every event happens or does not, once, for everyone.
- **An influence on an entity is on its own value.** "The Fed hikes" says what it does to banks' value, not to banks
  against the average industry. In a broad fall most industries may lean down together; that is a result, not an error.
- **An "as today" answer pushes nothing** (Roy): an answer that says nothing changes has no influence on any entity.
- **A win needs a minimum move** (Roy): a simulated world counts as a win or a loss only past a minimum size, so many
  small influences cannot make a call by themselves. In between is "flat". The size is set in step 4 of §9, by test.
- **The call** is principle 4, in one place in the code, for every kind of entity.
- **Borrowed odds are marked.** An entity no question reaches shows its parent's odds as its parent's, and makes no call.
- **"No effect" is not cover.** A place (win / lose, near / far) counts as asked only if a question really moves the
  entity, or a reason says why nothing can. On 2026-12-11, 100 of 255 "mapped smaller" places had no effect at all.
- **Grading follows the meaning:** event odds by what happened; calls by the entity's own price. Against the average
  industry is shown beside it, never as the verdict.

## 6. The steps of a run

Each step is written once and runs on any entity of any network layer.

| # | Step | In | Out |
|---|---|---|---|
| 1 | Read | the entity's sources | dated news and measured levels |
| 2 | Did it happen? | open questions, the news | answered questions |
| 3 | State | the old NOW, the news, the answers | the new NOW |
| 4 | Ask | the NOW, the outlook, what is already asked | new questions |
| 5 | Odds | the questions, the NOW, others' outlook | odds on every open question |
| 6 | Influences | new or changed questions, the entities in reach | influences |
| 7 | Pass | all influences | one pass up, one pass down (code) |
| 8 | Score and call | the whole network | win / lose odds, near and far (code) |

Two changes of order from today: **the state is written before the questions**, not at the end of the run, and **every
open question gets fresh odds each week**, not only those the news touched. Both the odds and the influences steps see
today's measured levels.

**Every state is written once a week** (Roy), in every layer, with news or without, so a quiet industry is not missed.
The daily look stays as today: cheap, and between weeklies it runs the steps only for the entities the news touches.

## 7. The patterns in code

| Pattern | Where |
|---|---|
| **Registry** | one list of kinds; each kind one entry of the same shape |
| **Pipeline** | the eight steps of §6, none of which knows the kind it runs on |
| **Belief network** | the passes of §4 (pure code, no model) |
| **Event log** | §2; append only |

A kind's entry, as a sketch:

```js
{
  kind: 'industry',
  layer: 2,
  entities: () => [...],            // which ones exist
  parents:  (entity) => [...],      // who is above it
  sources:  (entity) => [...],      // what it reads: web topics, measured series, filings
  statePrompt: 'network_state_industry.md',
  priceOf:  (entity, date) => ...,  // how its calls are graded
  sends: true,                      // false: an output only (the indices)
}
```

**The test of "plug and play":** adding the US dollar is one entry, its source, its parents and one state prompt. If a
step has to ask "is this a currency?", the design is broken there.

## 8. The models: one table

One table replaces the settings now spread over about 15 files: step → model, effort, number of runs. Each run saves the
models it used. Now we set only what a step NEEDS; the models are picked at the end, by test.

| Step | Judgement | What matters | Starting level |
|---|---|---|---|
| Find the news | low–medium | web search, true dates and sources | middle |
| The daily look | low | cheap, every day | cheap |
| State | medium | accurate, invents nothing | middle |
| Ask | high | finds what really decides | strong |
| **Odds** | **high** | calibrated numbers | **strong** |
| **Influences** | **high** | right direction and size, the whole list covered | **strong** |
| Did it happen? | medium | a wrong "yes" does real damage | middle, checked twice |
| Stories and notes | low | clear writing | cheap or middle |
| Pass, score, call | none | — | code |

**Picking:** two or three models on the same saved inputs, step by step; the cheapest that does the job well. Influences
start from `docs/mapping-test-set` (a draft). Odds need answered questions, so they take longest. **Luna runs every step until then**
(Roy, 2026-12-11), web searches too: good for checking the flow, not for judging the calls.

**Cost:** the industry states are measured (§13, step 3); the odds and the influences of the new questions are not. Savings
are left for later (Roy, 2026-12-11): caching the shared text, which no Claude call of the network does yet and which
matters for the odds and the influences, not for the states; batch mode at half price, for a weekly run that can wait;
one news search for related industries.

## 9. Getting there

The current network keeps running until step 7. Each step is tested before the next.

| # | Step | Done when |
|---|---|---|
| 1 | The records and the registry, filled from today's network — **BUILT** | the same scores come out as today |
| 2 | The model table — **BUILT** | any step's model changes in one line |
| 3 | **The industry state** — **BUILT** (beside the live network) | every industry has a dated state, and its own questions or a reason for none |
| 4 | Influences on the entity's own value; the call and the grading the same — **BUILT** (beside the live network); every call has a size | one meaning of "win" from the prompt to the grade |
| 5 | The passes: no echo, one event once | the tests of §10 hold |
| 6 | Companies on the same steps; a company's own big event opens its chain | a company needs no call above it to be asked about; and no call above it stands in for its own (`networkView.speaksFor`: an industry's, sector's or theme's call speaks for a company today) — it shows its parent's odds, marked, with no call |
| 7 | Side by side with today's network, then the switch | Roy chooses, on the comparison |
| 8 | Pick the models (§8) | the table is filled from tests |
| 9 | Freeze the rules, start the forward test | a start date is written down |
| 10 | **The UI** (§12) | — |

## 10. How we know it works

- **Code tests:** one event by two routes counts once; nothing sent up comes from above; a run always ends; a new kind
  runs with no change to a step.
- **Stability:** the same world run twice gives nearly the same calls.
- **The odds:** against what happened, and against equal odds. Ten questions were graded by 2026-12-11, far too few.
- **The calls:** against the entity's own price at 3 and 6 months, and against the plain question asked with no network
  (`control.js`, which must ask with the same meaning of "win").
- A rule changed after the freeze starts the count again.

## 11. Decided by Roy, 2026-12-11

| Question | Decision | Where |
|---|---|---|
| Can influence skip a layer? | No | §4.1 |
| What does an "as today" answer do? | Pushes nothing | §5 |
| How small a rise is a win? | No single minimum: a call is small (1), medium (2) or large (3), by the same rule at each (2026-12-11) | §5 |
| Which model, until the costs are dealt with? | Luna, for every step, web searches too | §8 |
| How often is a state written? | Once a week, every state | §6 |
| What is "as today" for something already moving? | Its PACE: prices that keep rising as fast push nothing. Proposed 2026-12-11 and built so; Roy said to go on | §5, step 3 |

**Watched in step 4** (measured 2026-12-10, before it; what came of it is in §13):
- The mapping trial gave 87 near calls up and 1 down BECAUSE its "as usual" answers were mapped up: it ran without this rule.
- Leaving the "as today" links out of the live network moved far calls from 26 up / 39 down to 42 / 23, but near calls
  to 79 / 1. So the rule alone does not balance the near calls.
- A no-clear-move zone of 1 barely changed the trial's calls, so a minimum move may have to be larger than that.
- The rule needs each question to store TODAY'S LEVEL and which answer means "as today". Luna could name that answer for
  98 of 320 questions, so it is set when the question is written, not guessed afterwards.
- Several questions on one theme (the Fed, inflation, tariffs) still add up as if independent. §4.3 covers one event by
  several routes, not several questions on one theme; step 4 has to settle this too.

Both rules are tested together on one saved network, and the split of calls is shown to Roy before anything goes live.

## 12. The UI — last

Not designed here. We go through it at the end, when the records it shows are settled. It will have at least these to
place: an industry's state (now and outlook), borrowed odds marked as borrowed, what influenced an entity from above, from
below and from the side, and why a call changed (the event log).

## 13. Built

**Step 1 (2026-12-11).** On the live run of that week, the old and the new code give the same scores, lists, flags, pages
and prompts; and the run read as records and back gives the same network and the same scores.

- `services/situation/entities.js` — the registry: macro, the indices, sectors, the GICS levels, themes, companies. The
  checks on a code's first letters, spread over about 20 files, read it now.
- `services/situation/targets.js` — one list of what a run is scored for.
- `services/situation/records.js` — the four records, both ways. **Nothing runs on them yet.**
- Deleted: the layered build (its caps, its promotion, its prompt, its setting) and the exports nothing used.

Left for later, on purpose:
- **The event log** — it records changes, and nothing writes these records yet: step 3.
- **`today` and `as_today` on a question** are empty: they are set when a question is written (§11), step 3.
- **The registry holds what today's code needs.** The state prompt, the sources and the price (§7) join it with the steps
  that use them.
- **The state prompts still describe questions** they no longer write: step 3 rewrites them.

**Three bugs step 1 found, fixed (2026-12-11):** a company never got its SECTOR's call (the row is `S_45`, the company
holds `45`) — the sector now speaks after the nearer baskets and before the themes; the outcomes review was offered a
follow-up the code refused; a dead setting. And one found on the way: the today list never found a THEME's call, saved as
"Quantum (theme)" and looked up as "Quantum".

**Step 2 (2026-12-11).** `services/situation/models.js`: one line a step — model, effort, runs. No value changed: the
models are picked in step 8. The trade, the setup, the heating read and the today list are in it too. Each run saves the
models its steps were set to (`models` on the run). A test fails when a module names a model itself, or when a line of the
table is used by nothing.

**Step 3 (2026-12-11).** Every industry and theme has its own state and questions, on dev, beside the live network:
152 states, 494 questions, $12.95 (40 searched by Sonnet, 112 all on Luna for $5.02). No failure, no empty place, no "as
today" answer that pushes; 512 answers up and 505 down; 269 of the questions are answered past six months.
- Doubtful: not ONE of the 608 places was answered "nothing can move it", so some questions may be forced.
- The weekly run is on no schedule, and nothing answers these questions yet (step 5).

**Step 4 (2026-12-11).** `services/situation/value.js`, tried by `scripts/value-trial.mjs` on a saved copy of the last run.
- **Own value:** `prompts/situation_influences.md`. The old prompt (against the average industry) stays the live network's.
- **As today** (`frame.js`, brought back from 2026-12-10): today's level, the answer that means as today, and the topic. That
  answer is not even asked about, and pushes nothing. An ANSWERED question pushes nothing either: it is part of today.
- **One subject counts once:** a topic's questions are averaged and drawn together.
- **Grading:** the verdict reads the calls' own price; against the average is beside it. The control is asked the same.
  Both apply to the live scorecard now; the forward test had not started. A call is graded right when its price moved that
  way at all: the minimum move is in effect sizes and has no price yet.

- **A call has a size** (Roy, 2026-12-11; `value.SIZES`, `callOf`): the rule (60% + 40 ahead) is read at three net moves, small
  1, medium 2, large 3, and the call is the largest it still passes. A large up is a 60% chance of a LARGE rise. Below small is flat.

| Calls (163 rows) | up small | up medium | up large | down small | down medium | down large |
|---|---|---|---|---|---|---|
| Near | 13 | 3 | 0 | 3 | 0 | 0 |
| Far | 4 | 5 | 3 | 15 | 3 | 1 |

Measured before the sizes, calls up / down by the least move a win needs:

| A win from | Near | Far | S&P near | S&P far |
|---|---|---|---|---|
| today's network | 69 / 23 | 23 / 40 | — | — |
| 0 | 19 / 4 | 13 / 21 | 23 / 75 | 24 / 75 |
| 0.5 | 19 / 4 | 13 / 20 | 16 / 66 | 18 / 69 |
| **1 (one small effect)** | 16 / 3 | 12 / 19 | 10 / 54 | 13 / 61 |
| 1.5 | 4 / 0 | 8 / 6 | 5 / 42 | 8 / 52 |
| 2 | 3 / 0 | 8 / 4 | 2 / 31 | 5 / 43 |
| 3 | 0 / 0 | 3 / 1 | 0 / 12 | 2 / 28 |

- **Today's levels decide it.** The first trial ran without them by mistake: 71 of 306 questions had an "as today" answer,
  not 156, and the calls were 22 / 18 near, 11 / 38 far, with the S&P at 2 / 79.
- **The questions from above lack a better side.** Of 58 that move the S&P, 29 can only push it down and 11 only up: they
  were written without today ("above 3%", when it runs at 14.8%). Of all 306, 84 can only push down and 53 only up; 28 against
  13 in the economy's, which carry about three quarters of the lean. The groups' own, written from today, are balanced. So the
  economy and the sectors must be asked the same way; until then the S&P and the far calls lean down.
- One Luna run, and the calls have no results behind them: this shows the split, not which size is right.
