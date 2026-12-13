# Proteus — the setup layer: from THE TRADE to THE SETUP (draft, 2026-12-06)

**Status: SPEC AGREED with Roy, step by step (2026-12-06) — §3 and §6's decisions; §7 the build plan. BUILT: steps
1–8 done 2026-12-06 (services/proteus/: facts, levels, model, run, store, track, layer, grading, view;
prompts/proteus_setup.md; the company page's "How we would trade it"). A reaction question on the next report gets its
day from code (`report: true` — the first close that holds it, from the report's hour). The paper tracker (track.js) is
the one mechanism the wakes and the grading share. Step 8's two reviews added (Roy, 2026-12-06: "fix all"): a horizon
with a FILLED plan still open is HELD — carried into the next doc with its filled plans only, never redrawn, while the
trade keeps that horizon (key, side and end); an open fill on a horizon the trade changed closes at the revision's close
(`closed_at`, why `revised`); alternatives cancel at the first fill; his last setup and its fate open every run; a due
wake once per doc and scenario; failed runs back off (3 since the last good one); only closed bars; and users see no
odds (Roy: "remove the chance").**

The next layer under Prometheus in the state chain (state-chain.md §4.3). Prometheus's trade says which way, how far and
by when — the business. Proteus says where to get in and out, and when — the price path. Worked on AVGO's live trade
(2026-12-06, close $317.18 on 2026-12-04).

## 1. The input

| From | What |
|---|---|
| **Prometheus — the trade state** | per horizon: its end, BUY · HOLD · SELL, the price target and its σ band (the PT's uncertainty — NOT a stop), conviction, what decides it, "breaks if" (a BUSINESS event, no price), the scenarios with odds and prices; the trade or no trade, why, the story. **No stop, no entry, no timing.** |
| **The company state** | the price, σ, the calendar (earnings, the network's questions' dates) |
| **The measured profile** (stockProfile, code) | per scale: the noise (the normal pullback), the natural target, how often levels were reached |
| **The chart's structure** (swingStructure / get_price_structure, code) | daily and weekly: swing lows and highs, the fall, control (buyers / sellers), the tested rule's candidate stop and target, scenario B's break facts, heavy-volume days |
| **Price behaviour facts** (code, NEW) | per scale: how much of the normal pullback is ALREADY USED from where it started (AVGO: swing ~95%, short ~140%, long ~155% — a downtrend, not a pullback); the rebound and how much of it was given back (AVGO: $278 → $346.06, 42% back); volume by phase (the fall's heavy days, the rebound, the pullback now); the ATR against its normal |

## 2. Who owns what

- **Prometheus owns the business:** direction, target, horizon, and "breaks if" — passed down as the setup's EVENT EXIT
  (closed or re-judged whatever the price; Talos acts on it).
- **Proteus owns the price:** the price stop (in code, always fires), the entry, the targets, the when.
- **Code builds the LEVELS** by the tested rules (stock-playbook.md's thesis lens — Mentor's risk-based mode): the stop under
  the structure, the targets from the chart and Prometheus's PT, the entry as the highest price passing the minimum
  reward : risk. The labs: placing levels more cleverly is not an edge (~+0.1R whatever the placement) — a model
  inventing levels adds cost, not money. **Proteus never invents a number**; he picks from code's candidates.
- **Proteus JUDGES what code cannot:** when (now / after an event / after a condition), which path in, setup or none —
  as QUESTIONS WITH ODDS, so the judgment is graded.

## 3. Agreed (Roy, 2026-12-06)

1. **The noise counts from where the pullback STARTED, not from the entry.** AVGO: the swing noise (28.4%) from the
   $380.84 high is $272.70 — the chart's stop ($273.77) passes; measured from today it looked inside the noise.
2. **Questions about price BEHAVIOUR**, not only levels: has the move toward the stop already happened, the test (a
   higher low before a close under the low), the test's volume, the calming (ATR back to normal), the rebound's high
   retaken, the weekly turn.
3. **ONE SETUP PER HORIZON.** (A HOLD horizon has none.)
4. **A setup holds SEVERAL SCENARIOS** (A, B, C…) — **Proteus decides how they relate** (alternatives: the first to fire
   cancels the rest; or together, each with part of the risk), with a reason.
6. **JUDGMENT, NOT HISTORY (Roy, 2026-12-06: "history doesn't teach us nothing about an individual case").** Proteus
   judges the CASE — the trade's scenarios and what the coming event must show, how the stock got here (the fall, the
   volume, the ATR), what is priced in — and decides with a reason: before or after an event, which scenarios, how they
   relate. **No base rate in his input** (it would anchor him) and **no rule from other cases** (e.g. the labs below
   leaned to "wait for the report and redraw" — not a rule). History keeps two jobs only: σ and the noise (how THIS
   stock moves now — the stop's size), and the GRADER's yardstick (his odds and his setups against blind entries, so we
   know whether his judgment adds anything) — held by the grader, never shown to him.
5. **The scenarios are the answers of his path question** — e.g. AVGO h1, "by Mar 31, which first: a dip to ~$305 that
   holds above $278 (A, the test) / a daily close over $346.06 without it (B, the break) / a close under $278 (none)":
   each answer a scenario, code builds its levels, Proteus gives the odds; a scenario failing the minimum reward : risk
   is dropped. A timing variant (C: "A, but after Dec 9") when the event question says so.

## 4. The questions (proposal — the rules agreed in spirit, the set to settle)

Every question: its own date; 2–4 answers covering everything, each with odds; **resolved by code on the bars**; levels
from code's candidates; his odds are HIS JUDGMENT of the case (§3 6) — the grader compares them with blind base rates he
never sees; may be tied to a network question ("given Dec 9 guides over 15%"), so his answers move with its odds.

AVGO h1 (BUY, PT $364.25, to 2027-03-31): the event (the close on Dec 10 vs Dec 9: up > 1 ATR / within / down > 1 ATR);
the path (A / B / none, above); the behaviour (the next swing low above $278 before a close under it; on lower volume;
the ATR calming). AVGO h2 (BUY, PT $460.80, to 2027-09-30, weekly): the turn (a weekly close over $369.82 before one
under $278); the path; the run (the highest price by Sep 30 in bands from the chart's levels and the PT).

## 5. The output — THE SETUP (per horizon)

Setup or not (with why) · side · its SCENARIOS, each: when (now / after an event / after a condition), entry (a limit,
"at the level and below", Talos's strength check), stop, targets (1: the chart's / Proteus's run; 2: capped by
Prometheus's PT), reward : risk to each, odds · how the scenarios relate · the chart and scale Talos reads · valid until
(an unfilled limit) · the time exit (the horizon's end) · the validity range · the EVENT EXIT (Prometheus's "breaks") ·
why · his questions with their odds · rests on (the trade's id, the network's questions — a change above flags it).

AVGO, today's numbers (levels by code; odds not computed yet):

| | Scenario | Entry | Stop | Targets | R : R | |
|---|---|---|---|---|---|---|
| h1 | A — the test | limit $305 | $273.77 | $346 / $364 | 1.3 / 1.9 | kept |
| h1 | B — the break | a daily close over $346 | ~$310 | $386 / $364 | 1.1 / 0.5 | dropped (< 1.5) |
| h2 | A — the weekly base | limit ~$300 (today $317) | $270.79 | $432 / $461 | 4.5 / 5.5 (today 3.1) | kept |
| h2 | B — the weekly break | a weekly close over $369.82 | ~$308.50 | $461 / $495 | 1.5 / 2.0 | kept, borderline |

## 5b. The labs (2026-12-06) — the GRADER's yardstick, not Proteus's input (§3 6)

Base rates in σ, 102 large caps × 10 years (AVGO's levels): the h1 limit at $305 fills ~87%; trade A ≈ +0.11R / +0.14R
(T1 / T2); h2 A (the weekly base) ≈ +0.3R, stop first ~75%; h2 B ≈ +0.11R / +0.16R; Prometheus's PTs are TOUCHED in
~75% (h1, 80 sessions) / ~57% (h2, 200) of blind paths — so a PT "reached" is no credit by itself. "Days like now" (a
fall, a fresh low, a bounce) moved nothing. Before or after the report (98 names, 1,945 reports, 2021–26): before
+0.02R per chance with 10% of trades losing > 1.1R through a gap; after with the old prices −0.01R (most run away or
die); after REDRAWN +0.06R, 4% gap losses; no report +0.04R — differences ~1–1.5 standard errors. Lab scripts were run
from the session scratchpad (not kept in the repo).

## 6. Open

1. ~~The thresholds~~ / 2. ~~the minimum reward : risk~~ — **DECIDED (Roy, 2026-12-06): (b) EXPECTED VALUE FROM HIS
   ODDS.** A scenario is kept when p(target first) × reward : risk − p(stop first) ≥ **+0.2R** (the margin as proposed);
   no fixed reward : risk floor. His odds are uncalibrated at the start — the grader watches them, and the calibration
   (state-chain.md §8 1) corrects them once its counts are met. The user's own minimum reward : risk is theirs, at the
   book / Mentor.
3. ~~The scales vs Prometheus's horizons~~ — **DECIDED (Roy, 2026-12-06): (b) + (c).** Prometheus's live horizons
   (152 trades): 1 month 3 · 2–4 months 134 · 5–6 4 · 7–9 58 · 10–13 99 · 14–24 13 — ~112 longer than any scale.
   (b) **A YEARLY SCALE** is added to the profile (a year's σ, the weekly chart; its noise constant measured once the way
   v2 measured the others — how stocks move, not a rule from outcomes). (c) **Proteus PICKS the scale per horizon**, with
   his reason, from short / swing / long / yearly — by default the one nearest the horizon's length (e.g. AVGO h1, four
   months, may be read on the long scale because its fall happened on the weekly chart).
4. ~~SELL horizons~~ — **DECIDED (Roy, 2026-12-06): (c) SHORTS ON JUDGMENT, GRADED SEPARATELY.** A SELL horizon gets a
   short setup only when Proteus judges the case calls for one, with his reason; code mirrors the levels. The shorts'
   record is kept and shown apart from the longs'. (Prometheus's live book: 21 of 140 swing rows and 23 of 147
   long-term rows are SELL / STRONG SELL.) The short side's own noise is measured with the yearly scale (the profile
   reuses the long side's constants today). A sell with no short setup still tells a HOLDER to exit — the book layer's.
5. ~~The model, the cost, when he runs~~ — **DECIDED (Roy, 2026-12-06), as proposed:**
   - **Luna** (Prometheus's model: his December runs on dev cost $3.29 for 152 trades, ~2¢ a trade), switchable like the
     other house models.
   - **Woken by EVENTS only** — code watches the prices, never a tick: (1) a new trade with a BUY or SELL horizon (after
     Prometheus's run); (2) a revised trade (a new trade state); (3) the setup's own "when" comes due — the event passed,
     the condition met (a higher low printed, a weekly close over X); (4) the setup died before a fill (under its
     validity range, or ran away over T1) — redraw or drop; (5) an unfilled limit reached its "valid until".
   - **His own daily ceiling**, e.g. $5 (as Prometheus's; "0" off). The first pass over today's book ≈ 250 horizons ≈ $5.
   - **The house's setup is a PAPER trade tracked by code on the bars** (filled, stopped, target reached) — what grading
     reads; users take it only through the book / Mentor, later.
6. ~~Where it shows; Mentor~~ — **DECIDED (Roy, 2026-12-06):** users see it on the **COMPANY PAGE** (the Forecast
   view's — one setup card per horizon under the trade: its scenarios, entry, stop, targets, when, why) — nowhere else
   for now (not Axl, not the lists, not the shortlist yet). **LIVE FOR EVERYONE from day one** (no admin-only stretch).
   **Mentor: after this layer is finished** — then decided how he uses the house's setup.
7. ~~Grading~~ — **DECIDED (Roy, 2026-12-06), as proposed** (on prometheus/grading.js's pattern, daily):
   (1) his QUESTIONS resolve on the bars by code; his odds scored on calibration AGAINST THE BLIND BASE RATE (code computes
   it per question when asked, stored with the grader, never shown to him); (2) his SETUPS as paper trades — per
   scenario: filled or not and at what, stop / T1 / T2 first, the result in R (a gap through the stop at its real
   price), or the time exit — AGAINST A BLIND SETUP on the same trade (code's levels, no judgment, placed at once): "the
   judgment added"; his "no setup" and "wait" calls graded too (what the blind setup made meanwhile); (3) longs and
   SHORTS apart, each scale apart; (4) apart from Prometheus — each layer on its own claim; (5) learning: calibration
   and weighting by skill apply on their own past their counts (state-chain.md §8 1, 4), prompt / rule changes are
   proposed and wait for Roy (§8 3); (6) read by the admin (a grades read like GET /api/situation/prometheus/grades) and
   at the review with Roy after his first month.
8. ~~Timing vs the plan~~ — **DECIDED (Roy, 2026-12-06): build NOW**, not after Prometheus's first-month review
   (~2027-01-04): his first setups rest on trades not yet graded, knowingly.

9. **A fall BIGGER than a normal pullback — DECIDED (Roy, 2026-12-06): (c) both candidates, flagged.** When the fall
   from where the pullback started exceeds the scale's noise (AVGO: −44% from $495 against a yearly normal of 36% and a
   long one of 28% — a DOWNTREND on those scales, by the profile's own measure), code offers BOTH the base candidate
   (the stop under the new low; the noise counted from the rebound's high) and the break candidate (a close over the
   last swing high, the stop under the higher low it leaves), each flagged "the fall exceeded a normal pullback on this
   scale". Proteus judges which is real — whether the fall is over — with his reason.

## 7. Build plan (proposed, 2026-12-06)

1. **The profile** — the YEARLY scale (a year's σ, weekly bars) and the SHORT side's own noise, each constant measured
   once (a lab like v2's); stockProfile VERSION 3.
2. **The behaviour facts** (code, pure, tested) — per scale: the pullback used from where it started, the rebound and how
   much was given back, volume by phase, the ATR against its normal.
3. **The candidate levels** (code) — per horizon and scale: the stop (the structure's, the noise counted from the
   pullback's start), the entries (the test / the limit for the reward wanted, the break), the targets (the chart's, the
   PT), each candidate's reward : risk; the short side mirrored.
4. **Proteus's run** (Luna) — input: the trade, the company state, the structure, the facts, the candidates; output: per
   horizon a setup or none, its scenarios (numbers ONLY from the candidates), his odds, how they relate, when, valid
   until, his questions in resolvable form, why. Checked by code: candidates only, EV ≥ +0.2R on his odds, a short
   with its reason. Stored as the house's (`situation_setups`, on the network's database rule — prod reads dev).
5. **The wakes** — after Prometheus's run / revision; code's watch for the when, the validity range and valid-until;
   his daily ceiling (PROTEUS_DAILY_USD).
6. **The paper tracking and the grading** — fills, stops, targets on the bars; the questions resolved; the blind base
   rates and blind setups; the grades; the admin's read.
7. **The company page** — the setup cards under the trade (API + frontend), in the "analysis" wording.
8. **Tests, the QA / CR cycle, a browser drive**, then the first pass over the live book (~250 horizons, ~$5).

## 8. The first-pass review (Roy, 2026-12-08)

The first pass on dev (219 runs, 12-06 → 12-08, $0.81; 67 names, 96 live setups) reviewed with Roy, then the prompt. Built
the same day (Roy: "do both together"):

- **His events named apart.** The house's events are EV1, EV2, … (the report's EPS question EV1 when live); every other
  house question H1, H2, … (network.housePicture). One numbering for both was the top refusal: 49 of 156 hand-ins named a
  plain question as the event a reaction reacts to. A refusal naming an H… now says it is a question.
- **Distances in the stock's own σ** (levels.stopRoom / awaySigma — descriptions, never base rates): each horizon says how
  wide a stop its scale normally gives (the profile's stop × σ, stockProfile.engine SCALES), each stop its width against
  that, each waiting entry its distance in σ over the horizon.
- **His reason, or a refusal** (model.checkHorizon — checks, not caps): `stop_why` for a stop wider than his scale gives
  (from the entry); `fill_why` for a fill of FILL_SURE (0.8)+ on an entry FAR_SIGMA (0.5σ)+ away over its wait;
  `target_why` for a first target past the trade's price target (the message says so when the entry itself is already past
  it); and one plan, one scenario — two scenarios on the same entry, stop and first target are refused (GEVO's twins).
- **Prices under $1** keep four decimals (levels.px): TCRX at 0.1382 had every level collapsed onto 0.12–0.15.
- **The blind yardstick** falls back to the deep stop's base when the price already sits under the structure stop on both
  charts (TCRX had none — the cause, not rounding as first guessed).
- **"Too few daily bars"** holds the trade after one run (layer PERMANENT) — it ran 3–4 times for QNT, SPCX, FPS.
- **The hand-in guard** MAX_SUBMITS 4 → 10 (MAX_ROUNDS 14), logged when it fires: CVX's five refusals were five real fixes.
- **The prompt** (prompts/proteus_setup.md): EV / H named; a CHOOSING THE LEVELS part (the stop fits the scale, the first
  target inside the trade's, one plan one scenario); the odds defined (fill includes the arming; target_first + stop_first
  may be under 1 — the rest the time exit); scale_why always; what hurts a short weighed in short_why; under-$1 names judged
  in percent and σ; the question kinds and the follow-up rule moved to the tool's description.

Live check (2026-12-08, Luna): VKTX, COHR, TCRX first hand-in; ORC, SPGI on the third (a stop_why, a scale_why and a
target_why given); CVX — failed twice before — on the third. VKTX's 95% fill (+35%) and COHR's 33% stop stand: on their own
σ (VKTX 105% a year, COHR 57% a quarter) they are 0.27σ away and inside the scale's normal stop. Open: sub-$1 names stay
covered (Roy's call — no price floor).

**The way in (Roy, 2026-12-08: "why Proteus tended for breakouts").** 76 of 108 live plans were breaks, though a break's
typical value was +0.36R against a limit's +0.80R (×fill: +0.22R vs +0.35R) — not the numbers. The prompt's only `why`
example was a break ("…buy a confirmed recovery"), 39 setups' falls were flagged heavy, and waiting cost nothing (the fill
was not in the value). Fixed: each plan's WORTH (value × fill, model.worthOf) saved and shown back in his last setup; the
prompt weighs plans by worth, says neither way in is the safe one (a break gives up the move to the line and may never
trigger; a dip gives up certainty the fall is over); two neutral `why` examples, one each. Rerun on the six names: breaks
6 of 9 plans → 3 of 5 (the short breaks dropped for "no setup"; the long breaks kept, their reasons now naming the cost).
The next full pass, from scratch on names without a last setup, is the real read.
Then FRESH (runSetups `fresh`: his last setup tracked and held as ever, not shown to him), the same six: breaks 2 of 6
plans (ORC's and CVX's shorts — ORC's the best worth on its horizon); VKTX and COHR became dip limits; TCRX no setup (its
confirmed entry sat over the analyst's target). His last setup anchors him — a prompt change reads true only fresh.

## 9. On the new network (Roy, 2026-12-13)

His input is the trade, his output is the setup (network-architecture.md). The old network held his questions in its
company tree, linked both ways to the house's; the new network does not take links upward, price paths do not move a
company's value, and its weekly steps price everything with the model. So (Roy, option (a)):

1. **His questions are the setup's.** Saved on the doc with a `key` (`proteus|SYM|kind|day…`, one key across his docs),
   resolved by code on the bars, graded against the blind base rate — never written into the network.
2. **Tied one way.** Each `of` names a house answer (the new network's question ids, from the company's state: the
   report's question — the company's own nearest the report's day, the two calendars a day or two apart — EV1, the trade's
   events EV…, what the trade rests on H…), a direction and a strength, and keeps `p0`, the house's chance when he drew
   it. When the house's chance moves, his answer moves by the network's link rule: shift × (p1 − p0) ÷ (1 − p0), shift
   0.1 / 0.2 / 0.35 for small / medium / large (code's choice — the network's own small link is 0.1). His questions
   never move the house's: the old "to above" (2026-12-06) is gone.
3. **Wakes.** His question answered, a house question it hangs off answered, a plan's EV under +0.2R on the moved odds
   (not again after the tied question resolved), or a trade event inside his horizons with no reaction of his.
   The old `follow_up_gap` wake is gone (it read the old network's follow-up rule).
4. **His calibration ended.** His odds stay graded against the blind base rate, his yardstick (§5b).

The live setups made before 2026-12-13 rest on the old network's ids; they are redrawn as Prometheus re-models their
trades (each new trade wakes him).

## 10. The combined setup (Roy, 2026-12-13)

A trade's horizons often have setups on the same side (21 of 83 live docs on dev, 20 of them one way). The user sees
each horizon's setup AND, where they fit together, one combined plan:

- **Built by code** from his setups (combine.js) — no new judgment, no new number. A part a horizon (its best scenario by
  expected value), each keeping its own stop, target and time exit; the position split **equally by risk**, so the
  plan's R is the parts' mean.
- **Shared entry** when two entries are of one kind and within a quarter of the smaller part's risk (or the same
  candidate level): the one that fills first (NSC: 322.95 and 321.86 → one buy at 322.95, half out at 346.51, the rest
  to 365.43). Entries further apart are a staged entry (SNDK: the break over 90.63, the dip to 81.07).
- **Opposite sides**: no combination — the conflict is named (UWMC).
- Saved on the doc (`combined` / `conflict`), paper-tracked and graded as one more horizon (no blind of its own).
  On dev, 2026-12-13: 18 combined (5 one entry, 13 staged), 1 conflict.

## 11. The timing step (Roy, 2026-12-13)

"So the BUY NOW or WAIT UNTIL… actually mean something." The split: Prometheus says buy / hold / sell per horizon,
measured from today; **when to get in is Proteus's**.

- **A run-up question** (kind `runup`, model.js): from today's close to the close before a DATED event (`event` EV…, or
  `report: true`; code sets the day as a reaction's), up / within / down against its normal move (1 ATR × √sessions).
  Resolved by code once the event's day has a bar (grading.resolveQuestion); its blind base rate replays the same span on
  the stock's past. REQUIRED on every dated event within his horizons (as a reaction is), not one on the next session; an
  event with no day set has no run-up.
- **An order for an event lapses before it** (checkHorizon): a plan resting on a reaction or run-up of his with a day, that
  gets in before it (when now / close, or a date before the event), must have `valid_until` earlier than the event's day;
  it carries `before: { on, what }`. To get in after the event it arms on `when date` on or after its day. No exception.
- **His prompt** (proteus_setup.md, "WHEN TO GET IN"): the arming from his reaction and run-up answers — the move on the
  event and little before it → close to it; a run-up → now or the first dip; priced in or two-sided → after it; nothing
  dated → the levels decide. He says why.
- **The page's headline** (frontend houseTrade.utils entryHead) follows his plan worth most (bestPlan: EV × fill): "Buy now." only at today's price;
  a plan that waits is watched from now, with the day it lapses — "Watching now: buy on a dip to $X, until Mar 31, 2027";
  "Watching now: buy on a close above $X, until …"; one that starts on a day "From Jan 20, 2027: buy on a dip to $X,
  until Feb 9, 2027 — before the results on Feb 10, 2027". A HOLD before the BUY with his plan on the longer horizon: his entry decides, the short hold said as no gain; with
  no plan, the wait the horizons show, as before.
- Live setups drawn before this keep their dates until his next redraw.
