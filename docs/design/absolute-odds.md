# Absolute odds — every contract's odds are about the entity itself

Roy, 2026-12-08: "Odds are against company itself and not against industry. All odds." — then "Yes, all contracts odds
against their entity". And: "Company read — the trade comprises always from the input of network and the company own
state and questions."

## 1. The rules

1. **Every contract's odds are about the entity itself.** A company's win / lose is the chance its OWN price rises /
   falls over the window; an industry's, a theme's, a sector's the same for the group. Never "better than its industry"
   or "better than the average industry". (The market rows, `M_SPY` / `M_QQQ` / `M_IWM`, always were.)
2. **The company's read is the trade.** Prometheus's trade is built from the network's input (its call, every question
   above its baskets), the company's own state (the look, the Street, price, σ) and the company's own questions
   (prometheus/state.js — already so). The network's company score is an INPUT to it; the company page and Atlas show
   the trade's odds as the company's read.

## 2. Before

The network's mapping is layered RELATIVE (prompts/situation_industries.md, situation_company_map.md):
- a market code `M_…`: the index's own move;
- a sector `S_…`, an industry, a theme: against the AVERAGE INDUSTRY;
- a company `C_…`: against ITS OWN INDUSTRY.
Each contract was scored on its own code's effects alone, so a company's "win 50%" meant "beats its industry", and a
company with no question of its own that starts 6+ months out had no long-term read (61 of 155 on 2026-12-08).

## 3. The change — in code, no prompt or model change

The mapping stays as it is (a model judges "better than its industry" well; it is the right question). CODE adds the
layers up, in every sample of the network (industries.absoluteEffects, inside scoreIndustries — every caller: the
build, the updates, the company layer, the what-if scenarios, the macro read):

  entity's move in a sample = the MARKET's own move (`M_SPY`)
                            + its BASKET's move (the most specific mapped of its chain)
                            + (a company) its OWN move against its industry.

- **The chain** — an industry's from its code: sub-industry → industry → group → sector (`S_xx`); a sector: itself; a
  theme: itself; a company: its GICS row's sub-industry → industry → group → sector, then its themes.
- **Most specific, one per branch.** A sector effect is mapped BESIDE its industries' (the mapping prompt), a summary
  of them, not an extra layer: of one branch's effects on the chain, only the most specific counts. A company's theme
  counts only when the branch mapped none of its GICS chain (its own effect, against its industry, carries what its
  theme adds).
- **S&P 500 for all.** QQQ / IWM are not used as an entity's market (a possible later refinement: by index membership).
  No beta: a branch's market effect counts at its mapped size for every entity.
- **Timing travels.** Each layer's effect keeps its own `starts` / `lasts`, so it counts in its own window: a company
  inherits its industry's and the market's long-term effects — the empty long-term reads fill.
- **The story split per layer.** A story asked several times still counts once per entity, per layer (market, basket,
  own) — a branch's market and basket effects are not averaged into one.

## 3b. Both sides — every question, every contract (Roy, 2026-12-08)

"Map the good side — a rule for All questions for All contracts." Found on dev 2026-12-08: of 24 live questions with a
market effect, 33 effects were down and 7 up (one on the S&P itself); the good answers of the market's drivers (the Fed
cutting because inflation fell, spending rising, S&P earnings growth) carried NO effect, so the S&P read 0% rise / 36%
fall over 6–24 months. In the company layer, 863 of 1,993 earnings-question answers were empty — mostly the likely good
one ("revenue up year over year: nothing; down: down") — because the company map asked "better than its industry?" and
its rule 5 said "an answer where nothing new happens moves no company".
- prompts/situation_industries.md: rule 10 BOTH SIDES; the market's drivers (growth, jobs, spending, rates, inflation,
  credit, S&P earnings) map both sides; the "expect a handful" limit is gone.
- prompts/situation_company_map.md: a company's effect is on its OWN PRICE, from what the answer says about THIS company
  (code adds its industry's and the market's moves — those are never counted here); rule 5 BOTH SIDES.
- **No assumed drift** (Roy: "in reality there is a drift for a reason, not just natural rise"): the drift comes from the
  questions — earnings that grow, a calm economy — mapped on both sides. History is a CHECK, never an input. On the
  re-mapped dev network (all 317 live questions, 2026-12-08, in memory) the S&P read rise 70% / fall 25% near and
  56% / 40% far, against its history since 2007 (12 months: up >5% 70%, flat 15%, down >5% 15%).
- `scripts/remap-both-sides.mjs` re-maps a sample, dry run.

## 3c. The market is the top of the same layer (Roy, 2026-12-08)

The market is a contract in the macro layer, mapped from the same questions and scored in the same pass as the
industries; the layers stack: market → sector → industry → company, each adding only what it changes on its own. Every
entity's market is the S&P 500 (QQQ for tech or IWM for small caps: a later refinement).

**Open (Roy, 2026-12-08: "we might set the rule for All contracts — that they are measured against themselves"):** map
the industries, sectors and themes on their OWN price too, as the companies now are — then code would stop adding the
market to them (it would be in their mapping), and the companies' basket effect would need the same care. Not decided.

## 6. The call under absolute odds (Roy, 2026-12-08: "1 and 2")

When every odds is the entity's own, a likely-rising market lifts nearly every contract with it (on the re-mapped dev
network: 157 of 161 industries and themes over 60% to rise near-term). A call — the lists, Prometheus's queue, a BUY —
therefore needs ALL THREE:
1. **it makes money on its own** — a WIN's rise likelier than its fall (a LOSE: its fall likelier than its rise);
2. **it is worth picking over the market** — its rise at least MARKET_MARGIN (10 points) above the market's own rise
   in the window (a LOSE: its fall that much above the market's fall).
3. **a floor** (Roy, 2026-12-08: "Ok") — its side at CALL_AT (60%) or more, on every path and on the open questions
   alone (the tighter rule of 2026-11-27): without it a name the network knows little about ("16% to fall, 0% to rise,
   84% no change") was called, and coin flips (LZB long term 48% / 50%) were.
A company that falls less than a falling market is not a buy (Roy's question). industries.absoluteCall; each absolute
row carries `market` (the market's chances in its window). The market rows keep the old 60% rule alone.
**Prometheus (Roy, 2026-12-08: "compares to the network's predicted SPY, to the company itself and above 60 percent
odds"):** his verdict per horizon is the same three tests on HIS odds (his paths up / down — pricing.houseSide): a BUY
needs up ≥ 60%, up > down, up ≥ the network's S&P rise + 10 in the window (near to 6 months, else far), and the PT above
today's price; a SELL the mirror; no S&P read → HOLD. The fixed S&P return (ratingBands.MARKET_PA) no longer decides
it; the σ band only says STRONG. The S&P read travels in his state (`network.market`, state.marketOf) to the build,
compute_valuation and the light update; stored trades once by `scripts/apply-odds-rule.mjs` (today's price, both ways:
a HOLD that passes becomes a BUY). Dry run on dev's 214 trades / 471 open horizons (58 BUY, 71 SELL today): on the
re-mapped S&P (near 70 / far 56) 22 BUY, 21 SELL — only 85 horizons have either side at 60%+.

**Test 2 for Prometheus became PRICE, not odds (Roy, 2026-12-09: "vs SPY price expected rise and not odds").** On the
saved re-map the S&P read 79% to rise near, 75% far: the odds test asked a BUY for 89% / 85% and left 2 BUYs of 70
(SYK, NVT, LEU at 80 / 20 all HOLD). Now: his EXPECTED RETURN (the PT — Σ odds × price — over today's price) above THE
S&P'S EXPECTED MOVE in the window, no extra margin; a SELL below it. The S&P's expected move (pricing.marketWindow `exp`)
= (its chance to rise − its chance to fall) × √(2/π) × SPY's σ over the window (horizonSigma on SPY's profile): the
direction from the network's questions, only the size from SPY's own bars — no assumed drift. On dev (SPY σ swing
5.9%): +4.9% over 3 months, +6.9% over 6, +8.7% over 12, +12.3% over 24 (12 months sits on the S&P's long-run
average — a check, not an input). SPY's σ travels on the market read (`network.market.sigma`, state.marketOf; a
`spy_sigma` gap and no BUY / SELL without it; ruleRevision never judges without it). Tests 1 and 3 (60%, above the
other side) stay on his odds. Dry run on 623 open horizons (70 BUY, 84 SELL): 47 BUY, 23 SELL.
The NETWORK's own calls (industry / company rows: the lists, the heat map, the queue) still use the odds test
(industries.absoluteCall, MARKET_MARGIN): those rows carry chances only, no price — open.

**Company calls are graded against themselves** (Roy, 2026-12-08): a call made from now on carries `measure: 'own'` and
its edge is the company's own return (a LOSE call's, minus it); the basket's return and the excess stay beside it. Calls
made before keep their basket measure (companyGrades.gradeOne). The industry scorecard is still graded against the
average industry — open.

## 4. What it changes

- Every contract's p_win / p_lose, call, tail and paths (the paths now name the market's and the basket's questions
  too) — so the calls, the Swing / Long term lists, the names sent to Prometheus, the heat map's colours, the flags.
- The odds history: rows before the change are relative — a break on the day it lands (said on the chart).
- Industries and themes change at the network's next run; companies at the next daily score.

## 5. Build (2026-12-08)

1. industries.absoluteEffects + scoreIndustries `absolute` (default on); the split key per layer.
2. The company chains: networkView.companyChains (the gics_companies read shared with networkViews, plus themes);
   scoreParts takes them, and the head's own effects.
3. Wording: every text that said "against its industry / the average industry" for a contract's odds.
4. Tests; a before/after on dev data before any run writes.
5. **The remap written (2026-12-09)** — `scripts/remap-both-sides.mjs --apply`: every live question re-mapped (main +
   company parts, Proteus's left alone), the head saved as an `event` run, the companies' daily score re-run.
   **Luna needed batches.** The first try on dev's test model (gpt-6-luna) came back with 426 effects against the
   head's 2,284 (736 of 889 answers empty) and was stopped before it saved. Measured: given the sector layer's 719
   branches in ONE call, Luna answered 229 and skipped the rest — spread through the list, a normal finish, not a cut —
   while on the macro layer's 170 it answered every one; ~5% of its codes were GICS groups not on the list (2550, 5510).
   Fix (industries.askInBatches, shared with mapPart): batches of 100 under the test model only (testModel.mapBatch, a
   switch — `SITUATION_MAP_BATCH` a number or `off`; Sonnet / Opus map whole), a branch left out asked again once on
   any model, and the prompt line "answer every number, only listed codes". Re-measured: 2,402 effects (1,175 up /
   1,227 down), 88 empty, 0 unanswered, $0.13 for the network.
