# Atlas on the network: building a book from the house's forecast (Roy, 2026-12-01; DESIGN agreed — not built)

Atlas lost his house view when Pythia went to sleep (forecast-view.md §5a: `get_house_industries` returns none, the
hype brake and the Avoid flag are off, the industry cap stays). This plan rebuilds him on the SITUATION NETWORK: he uses
its view to choose the names, diversify, manage the book's risk and monitor it. Discussed layer by layer; each section
records what Roy decided.

## 1. The order of the build (Roy, 2026-12-01)

Top down, each layer narrowing what the next may choose:

| # | Layer | Reads | Hands down |
|---|---|---|---|
| 1 | Mandate | the question card (objective, horizon, the most it may fall, capital, constraints, benchmark) + PREFERENCES (§4) | the window (near / far), the limits, the user's bets and exclusions |
| 2 | School | selection + allocation, inferred, sticky (investorSchools.js) | the bar a name must clear; how risk is spread |
| 3 | Regime | where we are (the macro numbers) + where we are expected to be (the network's market read) (§2) | the strategic weights, the equity share inside the mandate, the style lean |
| 4 | Sectors / industries / themes | the Forecast view (heat map, sector rows, themes, flags) | the sleeves and their rough weight — _to discuss_ |
| 5 | Names | the Swing / Long term lists (houseBook), coverage | the holdings — _to discuss_ |
| 6 | Allocation | all of the above | the weights — _to discuss_ |

The regime moves weights inside the school, never the school (investorSchools.js:184).

## 2. The regime (layer 3)

1. **Regime = where we are AND where we are expected to be** (Roy): one read with two parts: now (the curve, CPI, GDP,
   unemployment, Fed funds, sentiment: `get_macro_snapshot`) and expected (the network's market targets SPY / QQQ /
   IWM, near and far, their `tail` and the crisis / upside flags).
2. **It may move** the equity share inside the mandate's range and the style lean (SPY vs QQQ vs IWM reads large vs
   growth vs small); **never** the mandate's limits, the school or the benchmark.
3. **A crisis (or upside) flag: STATE it, RECOMMEND one action with its cost, the USER CONFIRMS** (Roy). Nothing moves on
   a flag alone, at the build or in a review.
4. **When "now" and "expected" disagree**, the expected leads the tilt; the disagreement is said, never averaged away.

## 3. Horizon decides who leads: a strategic core and a tactical part

The network sees 0–24 months. A book's horizon may be ten years. As professionals do (strategic + tactical asset
allocation), the long horizon is not built from a short-range forecaster; the forecaster tilts it, inside a frame built
for the long run.

- **The strategic core.** From the mandate, the school and LONG-RUN EXPECTED RETURNS per asset class (over ten years
  the starting price matters most: stocks' earnings yield / CAPE plus growth; bonds' yield today ≈ their 10-year
  return). Broad ETFs and durable businesses fitting the school; long-run themes held for their own case. Reviewed
  yearly.
- **The tactical part.** Bounded tilts around the core from the network's calls. **Its size follows the network's
  record** (active value ≈ skill × √ bets: before the skill is measured, the tilts stay small): the scorecard's grades
  set how many points the network may move the book; it grows with good grades, shrinks with poor ones.
- **What the network does in a long book**: the tilts; ENTRY PACING (a 10-year book goes in over months, faster when the
  near window is fair — Mentor's timing read and the market's near odds); REBALANCING (for a long book a crisis flag is
  usually a reason to keep cash ready to buy the fall, not to sell the core); and AVOIDANCE (an industry called to lose
  on both windows gets no new money — a filter, not a sale).

| Horizon | Strategic core | Network-led part | The network |
|---|---|---|---|
| Swing (< 1 year) | small | most of the book | picks the industries and names, near window |
| 1–3 years | about half | about half | the far window leads the tilts |
| 10 years | 70–80% | 20–30% | tilts, entry pacing, rebalancing prompts, avoidance |

To build: **long-run expected returns by code** (SPY's earnings yield, the 10-year and TIPS yields, credit spreads —
ours, repeatable), the published ones (J.P. Morgan, Vanguard, BlackRock, via web search) as a cross-check Atlas cites;
**a tactical budget read from the scorecard**; **the core / tactical split from the mandate's horizon**.

## 4. The user's preferences (Roy, 2026-12-01: OK to all)

- **P1. On the mandate card**, one more field: "Anything you want in the book, or kept out?" (free text) or the choice
  **"Let's discuss it first"**. Stored in `<portfolio_mandate>` as `preferences: { want: [{ kind, what }], avoid: [...] }`
  (`kind`: theme / name / industry). Sticky like the school: they change only when the user changes them.
- **Each preference is placed with the network's view, said ONCE**: it agrees (calls it to win on the book's window) /
  it is silent ("your bet") / it disagrees: the reason, one recommendation (smaller, or phased in), the user confirms.
- **Where it sits**: a long-run conviction → the core; a timing bet → the tactical part. Its size is the user's when
  given, else Atlas proposes one from the allocation school and the network's view, and says so. The industry cap stands.
- **P2. An uncovered NAME goes to Prometheus automatically**, then a Resume card (today Atlas sends the user to the
  analyst's desk).
- **P3. A THEME the network does not have**: Atlas offers to put it in the house's forecast through the Forecast mode's
  route (situation/userQuestion.js); the user confirms; the build goes on meanwhile with it as the user's bet.
- **An industry** is always scored (every GICS industry). **An avoid** is taken out, its cost said once, never rebuilt
  through a proxy (the prompt's rule today).
- **"Let's discuss it first"**: the build does NOT start in the background. Atlas opens with the frame (the regime now and
  expected, what the network calls to win on this horizon, the flags); the user reacts; preferences are written as they
  firm up and read back; "build" starts the background build. A new builder state — talk before building.
- **P4. In a review, when the network turns against a user's preference**, Atlas raises it once per change of call, with
  a recommendation; the user confirms; he never trims it on his own.

## 5. Sectors, industries and themes (layer 4; Roy, 2026-12-01: all agreed)

The network scores every GICS industry at four levels (sub-industry → industry → group → sector), each a chance to win /
lose against the average industry, near and far, called at 60% (and only if it holds on the open questions alone); the
sectors as a whole (their ETF rows); the live themes; the weekly flags; the BRANCHES behind each call; and each
industry's sensitivities (exposure.js: the market, the 10-year, Brent, the dollar).

- **4a. A sleeve is the level the network calls** — mostly an industry or a theme. Sectors are the check against the
  benchmark (as today). The cap of a third of the book per sub-industry stands.
- **4b. Where sleeves come from.** The CORE: the benchmark's sector weights (neutral) plus the user's long-run
  preferences; the network only filters (no new money into an industry called to lose on both windows). The TACTICAL
  part: industries and themes the network calls to WIN on the book's window, the strongest call first.
- **4c. Called to lose → underweight** against the benchmark, long only, never a short.
- **4d. Diversify by STORY, not only by sector.** The network knows which branches push each call: two sleeves in
  different sectors on one story are one bet. Atlas shows the book's stories ("40% of the tactical part rests on X and
  Y") and its sensitivities ("a bet on rates falling"). One check: no single story carries more than about a THIRD of
  the tactical part — stated, recommended, confirmed by the user; never forced.
- **4e. A theme counts toward the cap through its members' industries**, so a theme sleeve and an industry sleeve cannot
  stack past a third in one industry.
- **4f. A flag on a sector or industry**: as §2.3 — state, recommend, the user confirms.

## 6. Names (layer 5; Roy, 2026-12-01: all agreed)

The hard rule stays: every name placed came out of coverage.

- **5a. Where each part's names come from.** TACTICAL: the window's list (Swing near / Long term far), inside the chosen
  sleeves, `on` (the network still calls it). CORE: Long term list names and long-term coverage, judged by the SCHOOL
  more than the price target (in ten years, "is it still a good business" outranks a 12-month upside). A name the network
  no longer calls enters the core only when the user asks or Atlas says why — the core is not a network bet.
- **5b. Ranking inside a sleeve.** (1) gate: passes the selection school, not `thesis_broken` / `retired`; (2) the
  network: the company's own call when it has one, else its industry's or theme's — **a name the network calls to LOSE
  is skipped even when its industry wins**; (3) order: Prometheus's upside to our target, then conviction; (4) the timing
  read only paces the entry (layer 6), never selects.
- **5c. A name or an ETF.** A sleeve takes an ETF (sector, industry or theme: URA for nuclear) when fewer than ~3 names
  pass, the allocation school is passive, or it is a core sector weight. **The longer the horizon, the more ETFs**
  (Roy): a 10-year book leans on them — its core mostly ETFs, names where the school finds durable businesses. The ETF
  must be in coverage (the passive route's rule today). *Changed by Roy 2026-12-02 (Milestone A QA: a 10-year core came
  out three stocks and cash — no analyst covers a bond fund):* THE CORE'S ETFs — one per asset class of the long-run
  returns (cash BIL, Treasuries IEF, TIPS TIP, IG LQD, HY HYG, US large VOO, US small IWM; `longRunReturns.CORE_ETFS`)
  — are placeable in the core without coverage; the core's bonds and cash are always those. *Changed by Roy 2026-12-02
  (the talk-first drive: no ETF was in coverage at all, so a theme whose covered names failed the school — nuclear under
  quality-value, 17 covered, 2 passing — had no way out, and Atlas re-screened it in a loop):* **a sleeve's ETF — sector,
  industry or theme — needs no coverage either**; the network's call on it is its case. A company is never exempt.
  Later, maybe: Prometheus covers ETFs (Roy: "maybe b in the future").
- **5d. 2–5 names a sleeve**: one is a single-company bet, more than five dilutes the best ideas. A small book takes
  fewer names and more ETFs (positions too small otherwise).
- **5e. Each name must carry its sleeve's story** — one line a name on how (from its company call's branches or
  Prometheus's thesis); if neither shows it, it does not qualify for that sleeve.
- **5f. Too few names**: a `<screen_request>` from the network's called basket for that industry or theme (feed.js's
  order) → Prometheus → the Resume card; meanwhile the sleeve's ETF, or cash, holds the place, said.

## 6b. Which companies a book may hold (Roy, 2026-12-08; BUILT)

Roy: "choose companies only if they are buy and to diversify choose ETFs, SPY, QQQ, bonds, or the mega cap companies";
mega caps "unless SELL". Every NEW holding is one of (services/bookPicks.service.js, checked in _sizePlan):
- **a fund** — SPY, QQQ, a bond ETF, a sector / industry / theme ETF: always placeable;
- **a pick** — a company the house analyst rates BUY NOW (his nearest open horizon; a BUY only after a wait is not one —
  the company page says "don't buy now");
- **a diversifier** — a mega cap ($200B+ in market value) the house does not rate SELL, covered or not.
Anything else is a BLOCKING check the go step hands back to Atlas (a book that breaks it is never generated). A name the
book already holds is never refused by the rule — the house's later HOLD on it is the review's to weigh. Each holding's
role rides on it (`pick_role`). A review's `add_item` (a name not held) is checked the same way: refused, the update
carries `checks.blocking` and its Accept is refused (`picks_refused`). A name that could not be CHECKED (the house's
trades or its FMP profile unread) is refused as unchecked — "try again in a moment" — and logged, never passed; a
symbol FMP has no profile for (crypto, FX) is outside the rule. On 2026-12-08: 15 companies were a BUY now (the rest of the analyst's BUYs come after a wait).

## 7. Allocation (layer 6; Roy, 2026-12-01: all agreed)

Today's Phase 5 (prompts/portfolio_system_prompt.md): weights by the allocation school (conviction ÷ σ by default),
correlation > 0.7 flagged, the mandate's hard limits, a bear case against the most it may fall. It does not see the
core / tactical split, the network's calls or the stories, and a book's holdings all fire AT MARKET on activation.

- **6a. Assets, then parts, then sleeves, then names.** (1) asset classes from the long-run expected returns and the
  most it may fall, then the regime's shift (layer 3) inside the tactical budget; (2) core vs tactical by horizon (§3),
  the tactical part sized by the network's record; (3) sleeves — core at the benchmark's weights, tactical by the
  STRENGTH of the call (75% weighs more than 61%), underweights where called to lose, then the caps (a third of the book
  per industry, a third of the tactical part per story); (4) names inside a sleeve by the allocation school, as today.
- **6b. "Conviction" in the formula is measured, not guessed**: Prometheus's conviction for the name, and in the
  tactical part the network's chance to win too — replacing the model's own 0–1 estimate.
- **6c. The bear case against two stresses**: a historical fall (2020, 2022) through each holding's real beta, and the
  network's crisis path (when a flag is up: its branches → each industry, through exposure.js). Either past the most it
  may fall → resize before proposing, naming the stress that bound.
  *Built (step 6, Roy 2026-12-02):* the historical fall is REPLAYED on each holding's own prices over the S&P's peak and
  trough (2020-02-19 → 03-23, 2022-01-03 → 10-12), not through a beta: FMP's betas were unusable (BND 0.99, TLT 2.4).
  A holding that did not trade then takes our own beta (weekly vs SPY, two years) × the market's fall, else the market's.
  The crisis path is not yet a number in the code check: a crisis flag is SAID under the plan, and Atlas weighs it.
  *Cash (Roy, 2026-12-02):* cash — the plan's `cashShare` (a floor, a crisis reserve) and what the industry cap leaves —
  sits OUTSIDE the split: the split is of the money in holdings; the 2% floor and the stress are of the whole book, the
  cash not falling. The hard limits hold at EVERY save (the go, the pane's Generate, a re-plan's Update).
  *Named names (Roy, 2026-12-02):* a `<screen_request>` with the user's own `symbols` is researched as the USER's run
  (booked to them, under their budget), never the house's.
- **6d. ENTRY IN TRANCHES (new build).** Atlas proposes a schedule in the plan (a 10-year book in thirds over ~3 months;
  a swing book at once), paced by the market's near odds and Mentor's timing read per name ("now" → the first tranche,
  "wait for $X" → later). The user confirms the schedule. **When a tranche's time comes, the USER CONFIRMS ITS ENTRIES**
  (Roy) — nothing goes in on the schedule alone. A crisis flag pauses the next tranche and asks (§2.3). One
  scheduled-entry mechanism under the `idea` kind, every workspace (on manual the user also confirms the fill).
  *Built (step 7, Roy 2026-12-02):* the default schedule is CODE's, graded by horizon — under a year at once; 1–3 years
  halves a month apart; 3–10 years thirds over ~2 months; 10 years or more thirds over ~3 months — Atlas may replace it
  for a stated reason. PROPORTIONAL: every holding takes its share of every tranche (per-name timing later). The save is
  the first tranche; the rest ride on the book's record (`entrySchedule`), counted from the first day Themis sees the
  book in position. A due tranche is a CODE card (no model turn): Confirm → the review's add step (add_to_item), Wait →
  a week. The pause reads the MARKET's crisis flags for the book's window; a held sector's flag (M1) is not read yet.
- **6e. A crisis reserve.** In a long book under a crisis flag Atlas may recommend holding X% back to buy the fall
  (through the cash floor); the user confirms. It is spent only when the fall comes, or released when the flag clears.
- **6f. Minimum position ~2% of the book.** Smaller does nothing to the result and adds monitoring; a sleeve that
  would go below it takes its ETF.

## 8. Risk management of a live book (Roy, 2026-12-01: all agreed)

Today (portfolioReview.util.js `computeReviewTriggers`): conviction fell, our PT ≤ entry or cut ≥ 15%, book down 8pt
since the last look, drift ≥ 10pt, trailing the benchmark by 3pt, earnings within 7 days; each holding's stop conditions
fire through its monitor. Two triggers (`industry_view`, `industry_verdict`) still read Pythia, asleep. Nothing measures
the book's fall from its peak against the mandate's "most it may fall" after the build.

- **R1. The fall from the peak, live.** The book keeps a high-water mark. At about **⅔ of the most it may fall**: state
  it, recommend one action. **At the limit**: recommend de-risking — the **tactical part first, the core last**. The user
  confirms (§2.3); nothing is sold on the limit alone. Replaces "down 8pt since the last look", which forgets every
  loss once a review resets the fingerprint.
- **R2. Stops by part.** A TACTICAL name keeps a price stop, in the stock's own σ on the book's window scale (Proteus v2),
  and it fires like any monitored stop — the user confirmed it with the plan. A CORE name or ETF has **no price stop**:
  a ten-year business that fell is cheaper, not wrong. It leaves on the THESIS (coverage `thesis_broken`, our PT ≤ entry)
  → a review prompt with a recommendation, the user confirms.
- **R3. The build's limits, re-checked weekly on the live book**: a third of the book per industry, a third of the
  tactical part per story, the two stresses of 6c. Drift past one → stated, a trim recommended, the user confirms.
  REBALANCING: the core back to target on a band (about ±5pt, or 25% of its weight); the tactical part is NOT rebalanced
  to target — a winner runs while the network still calls it, trimmed only by the caps.
  *Built (step 8, Roy 2026-12-02):* R1 on a RETURN INDEX stepped by the review's daily read (a tranche's money is a flow),
  its high-water mark on the book's record; the old "down 8pt" trigger removed. R2: the house's quarterly-scale σ stop
  (Proteus v2), √2 wider on a far-window book, FIXED at entry (not trailed), set at the plan and shown under it. R3 weekly
  on the live weights with its own time budget; the core's band is 5/25 (the tighter of ±5pt and a quarter of its
  target); the THEME CAP through members (deferred from step 6) is a hard limit on a build and a weekly trigger live.
  *Milestone B QA (2026-12-02):* the index steps on each holding's own price (a sale or a stop is not a gain — the first
  cut chained on value − cost and erased a stop's loss); the weekly findings stand until the next run; the band skips a
  book with unmarked holdings; a tactical stop is re-placed at the holding's size after each tranche; a tranche is rung
  and confirmed only through atomic claims (a stale read could ring it twice and buy it twice).
- **R4. Defence is cash and the core's bonds only.** Under a crisis flag: no puts, no inverse ETFs, no shorts (4c, long
  only). The tools are the crisis reserve (6e), pausing the next tranche, a smaller tactical part.
- **R5. The tactical part answers for itself.** Trailing the core over a full review cycle by more than its budget, or
  the scorecard's grades falling → its budget shrinks at the next review (§3's "size follows the record", live).

## 9. Monitoring — the review (Roy, 2026-12-01: all agreed)

Today: Themis (monitoring/themis.monitor.service.js) is a DOORBELL, LLM-free — once per book at end of day and on the
review cadence it reads the cheap trigger panel and posts ONE card; Atlas, opened in review mode, decides what. That
model stays; what rings it changes.

- **M1. The network's calls, gated to what the book HOLDS.**

  | Change | Tactical part | Core |
  |---|---|---|
  | A held industry / theme: win → no call | no doorbell; no new money, said at the next review | — |
  | A held industry / theme: called to LOSE | **doorbell**: recommend exiting the sleeve | **doorbell**: recommend an underweight, not a sale |
  | A held company: called to LOSE | **doorbell**: recommend the exit (5b's mirror) | next review, flagged |
  | A name leaves the Swing / Long term list | next review | ignored (the core is not a network bet) |
  | A crisis / upside flag on the market or a held sector | **doorbell** (§2.3); the next tranche pauses | **doorbell** |
  | The network turns against a user's preference (P4) | **doorbell**, once per change of call | same |

- **M2. A ratchet.** The fingerprint stores each held sleeve's and name's call; the bell rings once per CHANGE, never
  daily while it holds. One card a day per book, its triggers bundled; a quiet week says nothing.
- **M3. Two clocks.** The TACTICAL part on the book's cadence (weekly for a swing book, monthly for longer) plus the
  doorbells. The CORE yearly: long-run expected returns re-read, the core's weights and band reset, the tactical budget
  re-read from the scorecard (R5). Between yearly reviews the core rings only on a thesis break, R1, a crisis flag, a
  band breach (R3).
- **M4. Triggers replaced / kept.** Pythia's `industry_view` and `industry_verdict` → M1. "Down 8pt since the last
  look" → R1. `inversionFlip` → **"the regime read changed"** (now, or the network's SPY / QQQ / IWM call moved) — it
  drives the tactical equity share. Kept: conviction fell, the PT checks, the benchmark lag, earnings within 7 days.
- **M5. A tranche that is due (6d) rings the same doorbell** — one card for the user to confirm, beside any review
  triggers; no second notification path.
- **M6. A review touches only what changed.** It opens with the list of what turned and since when, one recommendation
  each, the user accepts per action on the existing Accept card. Outside the yearly core review it never rebuilds the
  book.
- *Built (step 9, Roy 2026-12-02: a CODE on each preference, written by Atlas from the forecast; holdings with no part
  count as TACTICAL; the core's yearly review every JANUARY):* services/networkTriggers.service.js — a snapshot of the
  network's calls on the book's window (held sleeves, held names' own and lead calls, SPY / QQQ / IWM, crisis / upside
  flags on the market or a held sector, tagged preferences) is kept on the fingerprint (`lastFingerprint.network`); the
  first read is the baseline, each review closes by taking it again (M2). The table above, with a NOTE severity for "next
  review" items (never rings Themis, never moves the signature). M3: the core's yearly trigger from 1 January (stamped
  `coreReviewedAt` when a review closes while it is due); the tactical clock by horizon (weekly under a year, monthly
  longer — HORIZONS.cadence, set until the first review). M4: the regime read = the network's market call moving (the
  inversion flip kept); Pythia's industry triggers were deleted in step 10. A held sector's crisis flag pauses a tranche too. M6:
  the review state opens with WHAT TURNED (the triggers now, without the weekly re-run). "Leaves the Swing / Long term
  list" is read as the network no longer calling the name on the window (the lists' own still-called rule).
  *Milestone C QA (2026-12-02; Roy: "dismiss counts as nothing"):* a DISMISSED review moves the clock only — not the
  core's yearly review, not a new baseline, and the doorbell keeps its memory; a review DONE clears that memory (a
  condition that comes back after it rings again). A holding the baseline does not know joins it at today's call
  (`absorbNew`: a later tranche, a fill after the close); a read with a failed part never becomes the baseline; the held
  sectors are the holdings in position's, a sector ETF counting for its sector; a tactical name whose lead call (its
  industry or theme) turns to lose rings; a sleeve's holdings ride in `detail`, never the label; preference codes are
  shown to Atlas and kept when the mandate is written again; the lead rule is networkView.leadCall's; the review's
  "what turned" is read once per review (10 minutes), and the network read has its own 15s budget.

## 10. The build plan (Roy, 2026-12-01: agreed — order A → B → C)

What it builds on: networkView.js (a stock's view and lead call, `basketView` for an industry or theme), forecast.js (the
view, flags, stories), exposure.js (sensitivities), scorecard.js (the grades), Axl's and the analyst's `get_forecast`;
the mandate card (desks/questions.js), the background builds (desks/builds.js), Themis, the Accept card. Tranches do not
exist — nothing in the `idea` kind schedules an entry.

**Milestone A — a new book built on the network** (useful on its own)

1. **A network read shaped for a book**: a `book` view on the existing `get_forecast` (one pipe, not a new tool) — given
   the window: the market read (SPY / QQQ / IWM near and far, the tail, the flags), each industry and theme (call,
   chance, branches = its story, sensitivities), the company calls for the candidates.
2. **Long-run expected returns by code**: a small service + tool (SPY's earnings yield, the 10-year and TIPS yields,
   credit spreads); the published ones via web search as a cross-check Atlas cites.
3. **The core / tactical split and the tactical budget by code**: the split from the mandate's horizon (§3's table), the
   budget from the scorecard's verdict; handed to Atlas as numbers in the prompt, never his to set.
   **Decided 2026-12-01 (Roy):** the mandate card's horizon has FOUR options — under a year (core 20% / tactical 80%, the
   near window), 1–3 years (50/50, far), 3–10 years (65/35, far), 10 years or more (80/20, far); old answers map tactical /
   swing → under a year, strategic → 3–10 years. The tactical part = the horizon's share × a factor from the network's
   record: **untested → 1.0** (Roy: "I don't care now that network untested. I test it myself in paper mode"), graded and
   failing → 0.5, passing → 1.0. What the tactical part gives up goes to the core.
4. **The mandate card**: the preferences field and "Let's discuss it first"; `preferences` stored in the mandate; the
   talk-first builder state.
5. **The prompt rewrite**: the six layers, P1–P3, §5–§7, 5f's screen request; Prometheus's automatic hop (today
   review-only) extended to the build; the Pythia sections out.
6. **The allocation checks by code** on `<portfolio_plan>`: the industry cap (a theme through its members), the story
   limit, the 2% minimum, the two stresses. The HARD limits go back to the model to fix; the never-forced ones (the
   story limit, 4d) are stated to the user. Each holding records its PART, SLEEVE, STORY and the network's CALL AT ENTRY
   (M2's ratchet and R2's stops need them).
   *Changed by Roy 2026-12-03 (the talk-first drives):* a book built in the background that breaks a hard limit is never
   marked ready — it goes back to Atlas (up to three times) told to RESIZE the holdings first and add cash only when
   resizing cannot fix it, said with why (a drive's Atlas answered the 2022 stress with half the book in cash); still
   breaking one after that, it ends "needs a change" with the limits named — Change or Dismiss, never a Confirm that
   cannot work.

**Milestone B — going in and staying safe**

7. **Tranches**: a holding carries an entry schedule, every workspace; a due tranche rings Themis (M5), the user confirms
   its entries; a crisis flag pauses the next one.
8. **Live risk**: R1 (high-water mark, the two lines), R2 (tactical σ stops, none for the core), R3 (weekly re-check,
   the core's band).

**Milestone C — the review**

9. **Themis's new triggers**: M1–M4, the ratchet in the fingerprint, the yearly core review, P4.
10. **Cleanup**: Atlas's side of the Pythia reads deleted (the hype brake, the Avoid flag in the review and the update's
    checks); Pythia's own code stays — she is asleep.
    - *Built (step 10, 2026-12-02): deleted HYPE_FACTOR and the hype brake, the AVOID flag, `avoidNames` /
      `avoidOkCovers` and `limitAddByRatio`'s `avoidOk` (industryLimits — `applyIndustryLimits` now returns `{ weights,
      cash, notes, capped }`); the avoid / hype checks in the review's add and scale-in limits (portfolioRebalance); the
      `avoid_needs_ok` gate in createBook, its reason, the batch route's 409 and the single-idea route's `avoid_ok`;
      `_markAvoidAdds` (the share-count drop it also did stays, as `_dropReviewAddCounts`), `plan.limits.avoid` /
      `braked`; the session's `settleAvoid` / `avoidRefused` / `avoidOk` / `dropAvoid` flow (portfolio.actions); the
      `industry_view` and `industry_verdict` triggers, `industryChanges`, `verdictTurns` and the fingerprint's
      `industries` baseline (portfolioReview.util, portfolioChat.captureFingerprint); on the client the AVOID confirm
      (PortfolioSurface, `avoidQuestion`, describeChange's AVOID suffix, the `avoid_industry` refusal copy). The cap,
      capFor / the single-industry exception, industriesFor and industryClassification stay.*

**What stays of today's Atlas**: the mandate card and the schools (investorSchools.js), `<portfolio_plan>` /
`<portfolio_update>` and the Accept card, the coverage-only rule, the correlation flag, `consult`, adopting a book,
rebalanceNotify, Themis's loop and the review fingerprint.

**Books built before this ships**: at their first review after it, Atlas labels each holding (part, sleeve, story) and
the user confirms; nothing is rebuilt.
