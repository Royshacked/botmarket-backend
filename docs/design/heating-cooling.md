# Heating up · Cooling down

Status: BUILT 2026-12-08 (§8 steps 1-6; BE 5c5d2104..; FE 7a686d0..) — driven on dev (scripts/drive-heat.mjs, 15/15). Code: services/heat/, services/houseJudge.js.

## 1. What Roy asked

UI principle 7 (2026-12-08): "There will be a list of heating up — this is the trends — can be themes, industries,
sectors, companies. The same for cooling down", measured by THE HOUSE'S ODDS MOVING; "a setup can also heat up or cool
down". Then (2026-12-08): "Each of the contracts has its context and odds and historic odds — we need judgement for
heating up or cooling down."

So it is NOT a points threshold ("+5 points since last week"). It is a JUDGEMENT, per contract, over three things: what
the contract is about now (its context), its odds now, and its odds over time. Code gathers; a model judges; code checks.
The same shape as For today (today-list.md).

## 2. The contracts, and what each already has

| Contract | Context (now) | Odds now | Odds history |
|---|---|---|---|
| Sector · industry · theme | its story, what drives it (the paths), its flags, its companies | near / far p_win · p_lose (the latest run) | every run's rows (`situation_runs`, weekly + event runs; 37 so far) |
| Company (the house's trade) | the trade's why, what decides it, what breaks it, its events ahead | its odds (tradeOdds: the scenarios going the verdict's way) | the trade chain (`situation_trades`, `prev`; 361 docs over 154 names) |
| Setup (a trade's plan) | the setup's why, each plan, its state (waiting / armed / open) | each plan's fill × target-first | the setup's earlier docs (`situation_setups`; 330 over 93 names) and its tracking |

Nothing new has to be stored to know where the odds were — only gathered.

## 3. What "heating" means (for the judge)

**Heating up**: the house's case for it is getting STRONGER and the odds are showing it, or are about to — odds rising
over more than one read, a fresh event or answer that moved them, a setup moving toward its entry with its odds holding,
a call forming (odds crossing toward 60%). **Cooling down**: the case weakening — odds slipping, a driver resolved against
it, a setup's fill fading, a call losing its edge. **Neither**: noise — one read up then back, a move with nothing behind
it, a big number on a thin story.

Direction is the CASE, not the price: a SELL call whose odds of falling rise is HEATING (the house's case is getting
stronger). Each row says which way ("the case to sell is heating up").

Judgement, not a rule: a 3-point rise over four reads with a decided driver can heat; a 10-point jump on one read with
nothing behind it may not.

## 4. The run

- **Gather (code)**: one block per contract — its context in short, its odds now, its odds path (date → odds, each read),
  and what changed between reads (a path resolved, a trade revised and why, a setup redrawn and why). A setup rides its
  company's block.
- **Judge (Luna)**: by level, so each call compares like with like — (a) sectors + industries + themes, (b) companies with
  their setups. Each returns HEATING and COOLING, ranked, each with one plain line of what is moving and why (no
  machinery, no prices — UI principle 1), and for a company whether the trade, the setup, or both. Any number, none
  allowed.
- **Check (code)**: only gathered contracts, once each, the line plain (today/model.js's checks, shared); the row's
  numbers (odds then → now, since when) are filled from the block, never from the model.
- **Store**: `situation_heat` — one doc a day (the prefix: prod reads dev's — the lesson of 2026-12-08).
- **When**: once a trading day after the chain settles — after For today (it can then read today's heat). Groups are
  judged only when a network run is new since the last judgement; companies and setups every day.

## 5. What the user sees

- **The Analysis department**: a "Heating up" and a "Cooling down" list (tabs or two sections), mixed kinds, each row:
  the house's base row (logo / name · verdict + horizon · price → target · odds) + **what moved** ("62% → 74% since
  Dec 1") + the one line. A row opens its contract page (company or industry / theme).
- **Axl** reads them (a `view: "heat"` on get_forecast): "what's heating up?".
- **For today** reads them as one more input (a company heating today is a reason; never the only one).

## 6. Later

- Grading: does a heating call keep heating (odds a week on), does it lead price? Logged from day one, graded later.
- Push: a contract that starts heating on a user's own names (their trades, portfolio) as an alert — not now.

## 7. Decided (Roy, 2026-12-08)

1. **Cadence**: as §4 — companies and setups daily, groups per new network run.
2. **One list** per direction, mixed kinds, for now.
3. **How far back**: since the contract went live, capped to its last 8 reads.
4. **The names**: "Heating up" / "Cooling down".

## 8. Build steps (after Roy reviews this)

1. The gatherer: the blocks per level with the odds paths; tests on fixtures.
2. The judge: prompt, submit tool, checks (shared with For today), the run; tests with a fake model.
3. The daily loop + `situation_heat` + the API.
4. The Analysis department lists + rows; Axl's view.
5. For today reads it.
6. A live run on dev, driven in the browser; QA / CR / docs.

### As built (2026-12-08)
- The heat runs inside For today's tick, before the list (one gate, the order sure); a failed heat retries next tick and,
  after the guard, the list runs without it.
- Code refuses a direction against the measured move (more than 2 points the other way): the first live run listed a group
  whose odds to lose went 65% → 97% as cooling, and a setup whose chance fell as heating.
- "then" is the first of the last 8 reads where the contract had that case (a BUY that was a SELL before starts at its
  first BUY); a setup's odds are its best plan's fill × target first.
- The first live runs on dev: ~150 s, ~$0.03 a day; 10-15 groups and 15-23 companies listed.
