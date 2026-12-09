# The situation network: a coverage contract for every entity (2026-11-30)

Status: BUILT 2026-11-30 (Roy: "Let's go", the §10 answers as proposed), run on dev (a build and two weeklies, §12). Code:
`coverage.js` (the places), `contract.js` + `grow.writeContract` (the step), `treeBuild.houseLimitOut` (the order), `market.js`
(sector rows), `industries.TAIL_AT` + `flags.tailFlags` (the tails), `review.coverageLines` (the card), the Forecast view's
sector tiles. Two departures from this draft are marked "As built" in §2 and §3. Parent: [situation-network-trees.md](situation-network-trees.md),
[situation-network-horizons.md](situation-network-horizons.md), [situation-network-layers.md](situation-network-layers.md). The rules that
hold now: [situation-network-current.md](situation-network-current.md) — the rows this doc would change are marked there.
To land BEFORE the forward test starts: it changes what is being tested.

Roy's question (2026-11-30): does the network cover the market, sectors, industries and companies well, and will it flag
"something good may happen in the broad market", "a crisis is possible", "this theme or industry is heating up"?

## 1. What is wrong today (measured 2026-11-30, dev, build run_bfbe99dc)

1. **The market hangs on one question.** SPY, QQQ and IWM are scored, but their odds come mostly from "Does US CPI reach
   4.0% by March 2027" (weight −0.84 to −1.25). SPY near: win 12%, lose 50%. **QQQ and IWM have no far window** (0% / 0–5%).
2. **No danger and no upside questions.** Nothing asks about a recession, credit stress (high-yield spreads, defaults), an
   equity drawdown, a volatility spike, a bond shock; nor about inflation back under 3%, a broad earnings beat, a new high,
   a cutting cycle. One credit question (an AI data-centre developer's default, 40%). The last build lost the old network's
   long ones (10-year above 5.25/5.5%, high-yield spreads above 500bp, unemployment 5%).
3. **34 of 118 sub-industries have no question; 20 more have one.** Among them: Interactive Media, all of Health Care
   Equipment / Supplies / Services / Facilities / Technology, six REIT lines, asset managers, exchanges, insurance brokers,
   life insurers, casinos, leisure, chemicals. Regional Banks and P&C Insurance hang on one.
4. **No sector rows.** The network scores 84 sub-industries, 15 industries, 3 industry groups, 3 market rows and 4 themes —
   not the 11 sectors as units.
5. **A live theme with no question** (Quantum computing) is not scored.
6. **The limits are full but are not the cause.** 128 of 130 open, 35 of 35 starts — yet the limit cut only 3 questions
   (long Energy ones). The build wrote about what fits and stopped.

**The cause.** The network asks what is in the NEWS, and checks coverage by one test: "does some question name this
industry in the next 6 months?" (`grow.fillGaps`). The gaps step may answer "nothing is decided here in 6 months" — it did
for ~58 industry lines — and is held to a third of a sector's industries. Nothing ever asks, entity by entity, **what could
make it win and what could make it lose, near and far**. So the market rows are whatever the news questions happen to
touch; a crisis or a rally appears only if a news story leads there; quiet industries stay blind.

Raising the limits alone, or a hand-picked list of market questions, would be plaster: the same blind spots come back with
the next news cycle.

## 2. The contract

Every ENTITY — the 3 market rows, the 11 sectors (new, §5), every scored industry (sub-industry, industry, group) and every
live theme — holds a contract of **four places**:

| | near (0–6 months) | far (6–24 months) |
|---|---|---|
| **win** | a live path that moves it UP by medium or large | the same, starting in the far window |
| **lose** | a live path that moves it DOWN by medium or large | the same |

- A **path** is a live question's option whose mapped effect on the entity has that direction and size, in that window
  (`horizon.windowOf`, the effect's start). Its odds do not matter: a 5% path still fills the place — the contract is
  about what is ASKED, not what is likely. **As built (2026-11-30): a sector's places count only effects on the sector row
  itself (S_xx), never on its industries** — otherwise any industry question would fill them and the sector row would not
  mean the sector as a whole (a change from the first draft, which counted its sub-industries; Roy's call).
- **Small does not count.** A "small" effect is how the model says "touches it"; the contract asks for what decides it.
- One question fills many places: a Fed question can hold the near lose place of dozens of entities.
- **Quiet, said out loud.** Where the model finds no medium-or-large driver in a window, it says so with a reason; the place
  is recorded `quiet` and shown (§7). A quiet place is asked again at the next weekly, not left forever.

For the MARKET rows, the contract's large places ARE the crisis and the rally: a large lose path for SPY is a crisis
scenario, a large win path is the upside. They are written fresh from the current state at every build and weekly —
not a fixed list.

## 3. The gaps step judges by the contract (CHANGES `grow.fillGaps`)

Today: per sector, the industries no near question names, "at most a third of the sector's industries", "nothing open"
allowed. With the contract:

1. Code lists each entity's EMPTY places (side × window), from the questions as they stand (asked, grown, mapped).
2. The step is asked per sector (and once for the market + themes), with the entity's empty places: "what would make this
   entity win / lose by medium or large, in this window? Hang it under a branch if one leads there; a new start if not;
   or say quiet with a reason."
3. A new question's places are known only after mapping, so the step runs → odds → mapping → the contract checked again;
   at most ONE more round for places still empty (so a build or weekly cannot loop).
4. The places a sector may add replace "a third of its industries": one question a sector for each 3 empty places, at
   least 2 (to set from the first dev run).

The THIN SECTOR rule (`grow.THIN_SECTOR`, 2026-11-30) becomes a case of the contract — a sector with few own questions has
empty places — and is folded in, not kept beside it.

**As built (2026-11-30) — a departure, Roy's call:** the contract is a step of its OWN after the mapping
(`contract.fillContract`, `grow.writeContract`, prompt `situation_contract.md`), and the old gaps step (`grow.fillGaps`,
with the thin-sector rule) still runs before it, inside the writing. The old step needs no mapping and is cheap; the
contract then sees what it left. Folding it in would change the writing's rules too; it can go once the dev runs show the
contract alone covers what it did. A group may add at most 8 questions a round (`grow.CONTRACT_MAX`): up to 12 groups ×
8 × 2 rounds bounds a run.

**Reworked after the first dev dry run (2026-11-30, Roy: "no plaster fixes").** The run filled 145 → 349 of 652 places
with 162 questions ($9.38), and showed four faults; each was traced to its cause:
- *Every place is answered explicitly* (`grow.readContractAnswer`): by a NEW question, by an EXISTING one (named by its
  number in the network — the writer could only write new ones, so it wrote the 10-year yield three times), or QUIET with
  a reason (the first prompt pushed against quiet; 0 of 507 were quiet). An unanswered place is counted and said.
- *The claims are checked against the mapping* (`contract.checkClaims`): a claim the mapping bore out fills the place; a
  pair the mapping never judged is mapped AGAIN, that pair alone (two runs, agreed — the mapping, not the writer, decides
  effects); a pair it judged otherwise (smaller, the other way) is a disagreement, counted, not overridden.
- *The market group writes first*; every sector group then sees its questions (the economy-wide drivers, written once).
- *The sector rows have evidence and rules*: their ETFs' beta and rate / oil / dollar sensitivities
  (`exposure.buildExposures` `sector_sens`), and a SECTORS section in the mapping prompt (only 7 of 1,011 effects landed
  on a sector row before it). Sector and market effects sit outside the mapping's 8 places.
- *Scope (Roy, 2026-11-30): every GICS sub-industry holds the contract*, knowing it means about one question an entity.

**The second dry run (2026-11-30)** filled 149 → 377 of 652 places with 108 questions ($9.43, 24 min): 0 duplicates,
0 unanswered, 6 honest quiet, sector rows 15 → 9 empty. Of 829 claims the mapping bore out 164 (+28 after mapping
again); 637 it judged SMALLER or another way. So most places still empty are ASKED: a question exists, the mapping
judges its effect under medium. **MAPPED SMALLER (Roy: "Ok", option 1)** is a third state beside filled and quiet
(`coverage.heldSmaller`, `effectSig`): recorded with its question and that question's mapping of the code; not asked again
until the question resolves or is mapped otherwise; on Roy's card. *Open:* the mapping keeps the SMALLER bucket when its
two runs differ (`industries.agreeEffects`) — it may shrink effects network-wide; to check on its own (one run against
two on a real build), since it changes every score.

## 4. The limits: contract paths first (CHANGES `treeBuild.houseLimitOut`)

Today the limits cut by worth × reach, questions due within 14 days first. With the contract, the order is:

1. due within 14 days, with those above them (unchanged);
2. **a question that is the ONLY path for some entity's place** (the entity loses the place if it goes), with those above it;
3. everything else by worth × reach (unchanged).

So a news question ranked low may now drop where it is kept today. The numbers (35 starts, 130 open, 8 long starts, 12 a
story) are then raised by what the contract needs — set from the first dev run, not guessed now. The long-start places
(8) count contract far paths first, so a rebuild can no longer lose the market's long questions.

**As built, reworked (2026-11-30):** a question that is some entity's ONLY path (with those above it) is kept BESIDE the
limits and counted in none of them — as a user's question is. The limits (back at 130 open, 35 starts, 8 long starts)
are the NEWS questions' room; the contract decides how many contract questions there are. One pool for both made them
push each other out (the dry run: ~290 open against 170), and any total would have been a guess. Two questions filling
the same place are not "only" paths: they compete in the news room like any other.

## 5. Sector rows (NEW)

The 11 sectors become scored entities, like the market rows (`market.js`): codes `S_10` … `S_60`, mapped DIRECTLY by the
mapping step (a sector-wide effect: "rates up hurts Real Estate as a whole"), scored, called at 60%, graded against the
sector's ETF (XLE, XLB, XLI, XLY, XLP, XLV, XLF, XLK, XLC, XLU, XLRE). Not summed from sub-industries: a sum of odds is not
odds. Shown in the Forecast view above the industries (a frontend change). Company parts are not opened by a sector call
(they are by its industries).

## 6. Tail flags (NEW, `flags.js`)

Two kinds beside move / jump / woken / heat / below:

- **`crisis`** — for a market or sector row: the chance its net falls by LARGE or more (the Monte Carlo already draws
  every path; P(net ≤ −large weight)) is at or above a level, or rose by a step since the week before. The flag names the
  paths carrying it.
- **`upside`** — the same for a large rise.

Levels to set from the first dev weeks (start: 25% and a 10-point rise). "Heating up" stays as built (company `heat` for
themes, `below` for industries, `move` for any row).

## 7. What Roy sees

The weekly card gains: the entities with an empty or quiet place (how many, which), the market's danger and good paths
(question, odds, weight), and any crisis / upside flag.

## 8. What stays, what is new, what changes

- **Stays:** stories from the news, trees, odds (3 runs), links, mapping (2 runs), windows, the Monte Carlo, calls at 60%,
  grading, the company layer and its parts, users' questions. The live network is kept: no wipe, no forced rebuild — the
  next weekly fills the empty places.
- **New:** the contract and its check (§2), sector rows (§5), the two tail flags (§6), the card lines (§7).
- **Changes:** the gaps step's test (§3, the thin-sector rule folded in); the limits' order (§4); and the market and
  sector odds will MOVE once they have real win and lose paths — today's SPY/QQQ/IWM calls may change. No graded series
  breaks: the forward test has not started.

## 9. Cost

More questions to write, give odds to and map. The first weekly after the switch carries the fill-in and may pass the
$10 weekly ceiling once; later weeks a little above today. A build: about $8.50 today, more by the number of questions
added (to measure on dev). Storage on dev's 512 MB Atlas cluster: small, watched.

## 10. Open (Roy's calls)

1. Does "small" count toward a place? (Proposed: no.)
2. Which entities hold the contract: every sub-industry, or industries + groups + sectors + market + themes, with
   sub-industries covered through their industry? (Proposed: all scored rows; to revisit if the cost is too high.)
3. Sector rows graded against the sector ETFs? (Proposed: yes.)
4. The tail flag levels (proposed 25% and a 10-point rise, set from dev weeks).

## 11. Build steps

1. `coverage.js`: an entity's places from the questions and their effects (pure), tested.
2. The gaps step on the contract, one more round after mapping; the thin-sector rule folded in.
3. The limits' order (contract-only paths second).
4. Sector rows: codes, mapping targets, scoring, the store, the Forecast view.
5. The tail flags and the card lines.
6. A dev build + one weekly (Sonnet): count the places filled, the quiet ones, the cost; set the numbers in §3, §4, §6.

## 12. The dev runs (2026-11-30) and what they changed

- **Build** run_a835ad11 (Sonnet, $16.18, 43 min; contract $7.72): 196 open (130 news + ~66 only-paths); places 271
  filled · 311 mapped smaller · 52 empty · 18 quiet of 652. The market no longer hangs on one CPI question.
- **Weekly 1** run_d4488ebf ($12.35; contract $6.35): 297 of the build's 311 mapped-smaller places carried (14 reopened by a
  changed mapping) — no loop. It showed three causes, each fixed at the cause:
  1. *The same event counted twice* ("10-year above 5% by January" and the contract's "…by May"): every writer's question
     carries EXTENDS (`grow.extendsBranch`: "this continues question N under its answer K"), and code hangs it there, so
     the two are one path. Questions written before it stay until a rebuild.
  2. *The weekly grew no follow-ups* ("200 questions is the stop" counted the whole network): the stop counts what ONE
     run writes (`growAll` `base`).
  3. *62 "moves" across a build*: the flags compare within the SAME network (`flags.weekBefore` follows `parent_run_id`
     back to its build).
- **Weekly 2** run_6dc46181 ($19.32, a one-off catch-up of 163 follow-ups; the limits cut 106 of them): the LIMITS' LINE
  (`treeBuild.limitLine`, RANK_CEILING) now holds back a branch that cannot clear the weakest kept question when the news
  room is full — exact, so only when full; with room, which written follow-ups survive is not knowable before writing.
- **Crisis / upside flags** fired on dev: Russell 2000 69% and Nasdaq-100 41% chance of a large fall (near; a 25bp Fed
  hike at 91% and the 10-year above 5% carry them), Real Estate 53% (far), Information Technology 32% chance of a large
  rise (near).
- **Every run carries the coverage record** (`model.carriedStats`, with the tree marker, sector layer and mapped targets):
  an override, a reopen, a user's question, an event update and a theme made live dropped it, and the weekly after one
  would have asked ~300 mapped-smaller places again.

## 13. The review (2026-11-30, two reviewers; Roy: "only core fixes")

1. *A contract past the ceiling lost the whole weekly* (the links and the rewrite then stopped it, unsaved): the contract's
   budget holds back what the rest costs — the links and the rewrites as the run before MEASURED them (`cost_by_stage`) —
   and is checked before every paid call (writing, odds, mapping), so the contract stops with a gap and the update goes on.
2. *The cut could empty a place* ("only path" is known before the cut; two paths were both open to it): after the cut, a
   place whose every path went gets its best-ranked one back, with the questions above it (`houseLimitOut`).
3. *Market claims read as "mapped smaller"*: the market-breadth rule (`industries.marketOnlyWide`; since 2026-12-09 the
   one-set cut in `industries.scoreReady`) took the effect off, and
   it was remapped for nothing. `checkClaims` tells it apart (NARROW: borne out on the raw node, not as scored); it is not
   remapped, and is recorded `why: 'narrow'` — on Roy's card as "asked, too narrow to move the market".
4. *A theme's own follow-ups stopped counting next week* (`toNodes` kept `themes` on starts only): a question keeps the
   themes it was written for, follow-up or not.
5. A comment said a pair left unmapped after its own remap was asked again; it is the mapping's judgement and recorded so.
