# Prometheus prices answers, code prices the worlds

Status: BUILT 2026-12-14 (Roy: "if it follows our principles and style — go"). services/prometheus/worlds.js; pricing.worldsFor /
repriceWorlds; network/score.js drawPlanOf (the shared draw); network/company.js worldInputs. His hand-in is effects only
(run.js refuses scenarios); stored trades from before keep their scenarios and the old light update until re-judged.

## 1. The problem

Roy, 2026-12-14, on NVIDIA's three horizons all at 75%, and SPY / IWM at 40 / 20 / 40 and 30 / 40 / 30:

> "it depends on — 1. relation between answers — and / or / nor; 2. what happens if one happens and the other doesn't —
> does it have an independent effect."

Today Prometheus writes 2–8 scenarios per horizon. Each names the network answers it rests on and has a price
(multiple × forward earnings, priced by code), but its CHANCE `p` is his own number. Code keeps the joint chance of its
answers (`joint`) only to scale `p` later (the light update). So:

- the chance of a path is a guess, and he falls back on round templates (25% bad case on every horizon);
- a path is "everything lines up"; the partial cases (approval yes, export limits too) have no path of their own;
- "and / or / not" between answers, and answers that move together, are not expressed anywhere.

Multiplying the answers' chances (option b) fixes none of these.

## 2. The idea

The network already solves exactly this for entities (score.js): it draws thousands of worlds — every question answered,
follow-ups only under what they hang on, timing questions deciding whether the outcome comes at all, linked answers
shifting each other's odds (`links`, `shift`) — and adds each answer's own effect. Counting worlds handles and / or / not,
partial cases and dependence, with no formula per case.

So: **Prometheus prices ANSWERS; code prices the WORLDS.**

- He says what each answer does to the company's value — his real knowledge, the company's economics.
- He no longer says how likely a combination is — the part he cannot know and the network already does.

One shared mechanism: the same draw the score uses (`drawWorld`, its plan, odds and links), not a second simulator.

## 3. What he writes (the tool's new shape)

Per horizon: `ends_on`, `decided_by`, `conviction`, `breaks`, `quiet` — as today. Instead of `scenarios`:

```
effects: [ {
  node_id, option          // the answer (N3 / pq id + its key), as today
  on: 'eps' | 'multiple' | 'price'
  by:  number              // eps: % change of forward EPS (+12 = +12%); multiple: points of P/E (−3); price: not used
  mode: 'adds' | 'sets'    // adds (default): combines with the others; sets: overrides (a deal closes at $X; a
                           //   delisting sets 0) — the highest-priority `sets` in a world wins
  to:  number              // with sets: the value (price $, EPS $, or the multiple)
  why: string              // one line
} ]
```

- An answer he names nothing for moves nothing. "As usual" answers move nothing (the network's rule).
- `adds` combine as: EPS effects multiply (1.12 × 0.95), multiple effects add in points. Applied to the BASE: the Street's
  forward EPS (or the method's metric) and today's multiple, as priceScenario reads them now (method pe / ev_sales /
  ev_ebitda kept, with its leverage guard).
- Time: an answer counts on a horizon only if its question is decided by `ends_on` (its resolve date, set or assessed;
  a timing question's outcome only in the worlds where it happens by then).
- The check refuses: an effect on an unknown answer; `by` beyond sane bounds (EPS ±80%, multiple ±50% of today's) without
  `why` naming the reason; two `sets` of the same priority; a horizon whose effects name no answer decided by its end
  (then it is `quiet`).

## 4. What code does (pricing.js + one new step)

For each horizon, N worlds (the score's SAMPLES and SEED, so it is reproducible and free):

1. Draw the world from the network's plan (the trade's questions and everything they hang on / are linked to).
2. Keep the answers decided by `ends_on`; apply their effects → EPS, multiple, or a set price.
3. Price it: multiple × EPS (or EV method, as now) → the world's price.

Out of the N prices, per horizon:

- `pt` = the mean (as today: Σ p × price).
- `rise` / `fall` = the share of worlds above / below today's price by more than the margin (marginPct, as now).
- THE SCENARIOS AS A SUMMARY: the worlds binned into up to five paths — large down, down, flat, up, large up (bands of
  1 and 2 × the horizon's σ margin) — each with its share (`p`), its median price, and the answers most common in it
  (its label: "approval and no export limits" vs "approval, but export limits"). Empty bins dropped.

Everything downstream reads scenarios with `p` and `price` as now: the BUY rule (houseSide: 60% floor, rise > fall, PT
vs price, the S&P / itself), the σ band, the page, the grading, Proteus. No reader changes shape.

## 5. What changes downstream

- **The light update** becomes a re-run: when the network's odds move, code re-draws and re-prices (no model, free) —
  instead of scaling `p` by joint now / then.
- **Revisions**: he is woken when an answer lands or a new question appears (as now); he edits effects, not chances.
- **Grading**: unchanged (PT and direction against the price at `ends_on`); a new diagnostic — each answer's effect
  against the move when it landed — tells which of his effects were well judged.
- **Proteus**: unchanged (reads verdicts, PT, scenarios' prices; picks levels from code).
- **The page**: the paths now read as the worlds' bins with their answers; "his number" (`p_his`) is gone — the chance
  is the network's.
- **Index funds**: the same, on index EPS (indexEarnings.js) — effects on the index's own questions; the sectors'
  pull reaches it through the network as today.

## 6. Limits (said, not hidden)

- Two root questions the network does not link are drawn as independent — as everywhere in the network.
- His effects are still judgment: a wrong EPS effect gives a wrong price. The new diagnostic (§5) measures it.
- No answer, no move: the base is "the Street's forward EPS at today's multiple". The normal drift over long horizons
  (earnings growing) is the Street's NTM number, not rolled forward — the same as today (noted earlier as a later
  correction for Prometheus and Proteus).

## 7. Build steps

1. `pricing.priceWorlds(trade, plan, base)` — the draw (reusing score.js's plan + drawWorld), effects, prices, the
   summary bins. Pure, tested on hand-made plans (and / or / not, partial cases, `sets`, linked answers).
2. The tool schema + check (model.js) — effects instead of scenarios; the prompt (prometheus prompt: write what each
   answer does to the value; never a chance).
3. completeTrade / lightUpdate on priceWorlds; stored trades keep their shape (scenarios with p and price, plus
   `effects` and `worlds: { samples, seed, week }`).
4. The page (frontend): paths as bins with their answers.
5. Re-judge the live trades on dev (≈ $1–2), compare: odds per horizon, the round-number pattern gone, verdict changes.
6. QA / CR / docs cycle.
