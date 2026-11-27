# The situation network: trees, read separately, ask together (2026-11-25)

Status: decided by Roy 2026-11-25; steps 1 (records, checks), 2 (read without questions, join) 3 (stories, grow, gaps: `grow.js`, probed live) 4 (conditional odds, story links, chain mapping: `odds.js`) and 5 (the build and its limits: `treeBuild.js`, not wired to the live build) built; step 6 (the updates, 2026-11-26: `update.js` tree mode, `grow.growNetwork`, the two ceilings in `watch.js`) built, live only for a network built as trees; step 7 (2026-11-26: forecasts marked `follow_up`, the scorecard's starts vs follow-ups, the board's "ends here" and story roles) built; what is left is wiring the tree build in. Parent: [situation-network.md](situation-network.md), [situation-network-layers.md](situation-network-layers.md),
[situation-network-horizons.md](situation-network-horizons.md), [situation-network-outcomes.md](situation-network-outcomes.md).
To land BEFORE the forward test starts: it changes what is being tested.

Agreed by Roy (2026-11-25): read separately, ask together · every answer is a branch · every point of §9.

## 1. What is wrong today (measured 2026-11-25)

Read from the two fresh builds: dev run_1e20ec8a (59 questions, $7.79) and prod run_2249c50d (64 questions).

1. **No trees.** 0 questions hang under another, in all 14 saved runs of both databases and in 2 dry builds. The code takes
   them; the state prompt never asks for follow-ups, the network call can only join the questions it is handed, and a
   sector's questions are written in a call of their own. Links exist (78 dev, 116 prod).
2. **One uncertainty asked many times.** Dev asks whether the new tariffs come in four questions (timing, China's response
   with "no new US tariffs" 30%, consumer goods with "not imposed" 37%, the end of 2027), each with its own odds.
3. **Impossible paths.** A link makes an answer likelier but forbids nothing: "not announced" and "China retaliates" can be
   drawn together.
4. **Thin coverage.** 79 of 144 industries (dev; 72 prod) have no question acting on them in the near window; 104 (100)
   have at most one.
5. **A fixed sector limit.** 3 questions a sector, whatever its size (6 industries in Utilities, 24 in Consumer
   Discretionary). A sector question reaches 3.2 industries on average. Only 5 (6) sector questions were cut by the cap:
   the prompt, not the cap, keeps them few.
6. **Layers that do not see each other.** Prod asks the chip remote-access rule twice, once in macro and once in
   Information Technology.
7. **Weak sector news.** Health Care's feed is mostly off topic; a good read of it still gives two usable questions for 10 industries.

## 2. The shape

A **story** is one starting question and everything hanging under it. A **branch** is one answer.

- **Every answer is handled** (Roy). Each answer of each question either carries a follow-up, or is marked **ends here** with
  a reason. None is skipped: follow-ups under the bad answers only would tilt the scores down.
- A follow-up holds only where its branch happens. It never has an "it did not happen" answer, and its odds assume its branch.
- A follow-up must change which industries win or lose. Otherwise its branch ends here.
- **Its role (Roy, 2026-11-27): to SHARPEN help and hurt.** The network exists to point at what can help or hurt
  industries. A broad branch ("the US strikes Iran") helps some and hurts others depending on how it plays out; its
  follow-ups ask the narrower things that decide which gain and which lose, and how much (Hormuz shipping cut for a
  month? a defense supplemental?). A broad branch does not end here; "ends here" is for a branch that already says
  clearly who wins and loses (`prompts/situation_grow.md`, "What a follow-up is for"). A branch may get SEVERAL
  follow-ups, up to 4 (`grow.PER_BRANCH`), each pointing at one industry or a few: one per channel, never two at the
  same industries.
- Links join DIFFERENT stories only. Inside a story the tree already says it.

Example: *Are the excess-capacity tariffs announced by 31 December?* → **announced**: *how broad?* → **broad**: *does China
retaliate?* · **not announced**: ends here (the trade truce is its own story).

## 3. The build

| Step | Calls | What |
|---|---|---|
| 1 Read | 12 | macro + 11 sectors, as now, WITHOUT questions. Near-empty answers asked again (built 2026-11-25) |
| 2 Join | 0 | code: one state, a section per sector; the answered questions still at work (`carryAnswered`) listed with it |
| 3 Stories | 1 | the starting questions, macro or sector, from the joined state |
| 4 Grow | by story, a few per call | each answer: a follow-up or "ends here". One level per pass, until the depth limit or nothing grows |
| 5 Gaps | 11 | each sector sees the whole tree and its uncovered industries: each one covered by a question it names, by a new question, or "nothing open now" |
| 6 Odds | 3 runs | as now, the odds of a follow-up CONDITIONAL on its branch. The parent comes from step 4, so the runs no longer vote on it |
| 7 Links | 1 | between stories |
| 8 Map | 2 runs | as now, each story shown as a chain; a follow-up's branches carry only what they ADD to the branch above |
| 9 Limits, scores, save | 0 | §5 |

- Coverage in step 5 is judged by the question writer's named industries, before the mapping; step 9 reports the measured one.
- Step 3 is shown the answered questions still at work. It does not ask them again; a story can START from one (its
  follow-ups hang under the answer that happened). This keeps the chain through history.
- A failed grow call leaves its branches open and is a gap. A failed sector in step 5 is a gap.
- The schemas are new calls, so the update schema (at the API's grammar limit) is not touched. Each is probed live first.

## 4. The records

- A node keeps `given` (its branch), `layer` and `origin` (macro or a sector, by what it is ABOUT).
- An option gets `ends`: the reason its branch stops, or null. A live option with no follow-up and no `ends` is **unhandled**: counted, shown.
- The Grow answers are kept on the run (`stats.trees`): asked, grown, ended, refused and why.
- **Promotion goes** (3 sectors reached → macro): a question is placed by what it is about from the start.

## 5. Limits

Judgment, not measurement. The dry build (§8) runs without the story, total and depth limits first, and they are set from what it shows.

**Decided by Roy 2026-11-26, after the unlimited dry build (built in `treeBuild.LIMITS`, `grow.js`):** depth 2 (a start and
one level of follow-ups: depths 3–4 changed no near call); at most 35 starting stories (the prompt asks about 30, its
causes and rivals counted); at most 100 open questions in all; the gaps step judged on NEAR coverage (an industry counts as
covered only by a question answered within 6 months, and gap questions are answered within 6 months: the dry build
covered 93 industries in any window but 44 near). 12 a story and 130 in all (Roy, 2026-11-27: raised from 6 and 100 for the sharpening follow-ups; the dev build that day cut 47 at 100). Kept from before: 8 long starts, the sector
places below. The table is the first proposal, kept as history.

| Limit | Proposed | Why |
|---|---|---|
| Starting stories | about 12 | 30 loose starts leave no room for branches |
| Open macro questions | about 60 | 12 stories with branches |
| Per story | 6 open | scores add up; may squeeze the largest stories |
| Depth | 4 | the first design multiplies four steps (0.85 × 0.25 × 0.75 × 0.55) |
| Continue a branch | chance from the start × impact | a flat 15% cuts rare, large branches (a 10% AI default) |
| Sector gap questions | 1 per 3 industries, at least 2 | about 48 in all; by uncovered industries, not a flat 3 |
| Long questions | 8 | unchanged |

A question moved out takes everything under it. A follow-up ranks by its branch's chance × impact × uncertainty × reach.

**Against "a follow-up under every answer":** 30 starts × 3 answers = 90 follow-ups, then 270; forced ones become filler with
invented odds. "Ends here" keeps the rule (every answer handled) without it.

**Against a minimum number of questions per industry:** it would silence about 80% of industries today (117 dev, 119 prod
have 2 or fewer), and it rewards duplicates. Instead the board shows how many distinct STORIES stand behind a call.

### 5.1 Causes and rivals of a trend (decided by Roy 2026-11-26; built: `grow.js` roles and companions, links, limits)

**The check** (the dry build's 22 stories and 149 follow-ups, read by hand, no cost): 15 stories are a DECISION with a
date (the Fed, the truce, 301, Iran, OPEC, chip rules, PJM, MA stars, copper, the capital buffer, the rail merger,
Canada autos, the NY food law, FCC ownership, C-band). Their other answers already say what breaks them. 7 are a TREND
that runs until something stops it: AI capex, jobs, housing, trucking, groceries, biotech deals, cable vs fixed
wireless. 6 of the 7 never ask WHY the trend keeps going (AI revenue, the patent cliff, fixed-wireless growth...); none
asks what could break it from TECHNOLOGY, DEMAND or COMPETITION (cheaper models or custom chips, GLP-1 eating, home
supply, freight demand, satellite). The breakers that appear are all finance or policy.

**Why:** Grow asks "after this answer, what follows?", so a tree grows only forward, into consequences. Causes lie
behind a story and rivals beside it; neither is a follow-up. The gap is the shape, not AI.

**The rule:**
- The stories call tags each story `decision` or `trend`.
- Every trend gets two starting questions beside it: **why it keeps going** (its revenue, demand or cause) and **what
  could break it** from technology, demand or competition (finance and policy are already asked).
- They are their own stories, joined to the trend by links, not follow-ups: their odds do not assume an answer.
- They rank before filler under the limits (§5). About 14 more questions at today's 7 trends.

**Checked on Sonnet 2026-11-26** (same reads; `storycheck.mjs`, $0.30 a check): the first wording tagged 2 trends of 33
(a dated threshold on a running thing was called a decision) and linked none of 3 companions. Fixed: the role follows
what a story is ABOUT; a companion has its own tree (`<trend>_cause`, `<trend>_rival`); a companion left unlinked to its
trend is asked once more, for that pair only (`storyLinks`), and one still unlinked is a gap. Then: 5–6 trends, every one
with both companions, all linked. A rival must name the FORCE and work against the trend, never the trend's own number
again: after that line 4 of 5 rivals named one (rig count, AI server backlog, PC shipments, discounting); one was still
a close cousin (professional services payrolls).

## 6. Updates (the largest part)

- **An answer arrives:** siblings' follow-ups are dropped (`dropOrphans`, as now); the follow-ups of the answer that happened
  become unconditional. Its branch is grown again if it has room.
- **The weekly run** grows unhandled branches and new questions with the SAME Grow call as the build, after the news is
  applied, and runs the gap step for sectors that had news. The missing-outcomes review keeps attacking the options, and
  only that: it writes no follow-ups (Roy, 2026-11-26); an answer it adds is grown by the next weekly Grow.
- **The rebuild** (Roy 2026-11-26, "B"; built): macro and every sector read fresh WITHOUT questions; the fresh readings are
  the descriptions; the news is applied to the questions as on a weekly; then ONE stories call sees the whole network and
  writes only the new stories (a new trend with its cause and rival; one the network already asks, in other words, is
  dropped and counted), the Grow grows what is unhandled, the gaps step looks at every sector, and the limits trim. The
  open questions STAY, so they are still graded. ("A", a fresh tree build every four weeks, was refused: every open
  question would leave the network ungraded.)
- **The daily news look** is unchanged.
- **Event updates do not grow** (Roy, 2026-11-26): they move odds, answer, wake and add questions as now; the follow-ups
  of an answer that happened take over at once (already written). A new question, a woken or added answer waits for the
  weekly Grow (a week at most). Events stay cheap and inside the $10.
- **Dormant answers stay** (Roy, 2026-11-26): a settled question's minority answers keep their signposts and wake as
  now. Grow handles them like any answer; their small chance ranks their follow-ups last under the limits. A woken
  answer with no follow-up is grown by the next weekly Grow.

### 6.0 After an answer: what happens next, and "fading" (Roy, 2026-11-27)

**What happens after a question is answered depends on the questions under the answer that happened.**

1. The answer is the **chosen path**: its own effect is in every path of the scores while its window lasts (weeks,
   quarters, years); alone it makes no call (a call must hold on the open questions, `industries.callSide`).
2. Its **follow-ups take over**: no longer conditional (their branch happened), they carry the story on with their odds;
   their answers add to the effect or offset it ("Is the tariff struck down by June?" can cancel "tariffs imposed"). The
   calls on that story come from them.
3. The weekly Grow grows them as the new first level, so the story moves on one answer at a time, under the limits.

**Fading is settled by this, not by a decay.** An answered effect ends or turns because of an EVENT, asked about in
advance as a follow-up with odds; the time window is only the backstop. **Prices play no part** (Roy): fading by what an
industry's price did would be the "priced in" argument he ruled out, would let the graded returns feed the forecast's
inputs (the test would partly measure prices feeding back), and would bring back inputs his 2026-10 tests found no edge in.

**A lone question (Roy's rule).** An answered question with nothing under the answer that happened — no follow-up, no
"ends here" — is LONE (the old layered questions are; a tree question rarely is):
1. **Ask its follow-ups**: the weekly Grow takes the answer that happened like any unhandled answer and writes the
   questions that sharpen what comes next.
2. **If none can be asked** (Grow ends it: nothing narrower would change who wins or loses), **the path CLOSES**: the
   question leaves the network and its effect stops counting. It has already happened; the network is about what is
   going to happen.

The same holds for an answer that resolves on a branch marked "ends here": nothing is left to forecast on it, so its
path closes when it is answered. BUILT 2026-11-27: `horizon.pathClosed` (an answered question whose answer ends here: its
effect ends at once — in the scores, the carry into a new build, the joined reading); `grow.loneAnswered` (the weekly Grow
takes the answer that happened, marked HAPPENED, and grows it or ends it).

Left out, small: an event that clearly ends an effect but matches no follow-up (a sudden settlement nobody asked about)
— a "has this answered effect ended?" check in the weekly is possible, as a separate small call (the update's schema is
at the API's grammar limit), if it is ever needed.

### 6.1 Loop guards (2026-11-26, Roy: no chaos, no endless loops)

- **Growth is wanted; growth without a ceiling is not.** Chains are meant to grow along what happens. But every source of
  new questions (Grow on unhandled branches, an answer grown again, the review's options and follow-ups, the gap step,
  later the company layer) adds to the count, and the count drives the cost (odds, mapping and review all scale with it),
  double-counts a story (scores add up) and invites filler. So the build's limits (§5) hold at EVERY update: when a new
  question would pass a limit, the one worth least (branch chance × impact × uncertainty × reach) goes to the dropped list,
  flagged; answered questions and ended effects leave on their own. The size settles; it does not climb.
- **The network does not convince itself.** The weekly rewrite lists the live questions in the description as WHAT IS
  UNDECIDED, with no odds. Every branch keeps its odds in the network; odds are set by the odds call from the news and
  the data, and moved by updates. So last week's 70% never comes back as this week's "fact".
- **The same news counted once.** Macro runs first in an update; if a sector question then moves on the same article, its
  link must not push macro a second time. **Checked 2026-11-26** (`tests/unit/situationDoubleCount.test.js`, through
  `runUpdate`): every layer's answer is applied BEFORE any anchor is taken, so macro's anchor holds the sector's new value
  and the link pushes by 0, either way round and in a loop. When only the sector moves, its link pushes macro once, by its
  move. Step 6 must keep that order: all answers (and Grow's new questions) first, anchors after, then spreading.
  Left as it is: a macro call that saw the article and left macro alone still gets the sector's push; the article then
  counts once, through the link.
- **No endless rewording.** The review leaves alone a question it changed in the last 4 weeks.
- **What already holds:** spreading stops after 10 rounds or under a point; a link pushes by its source's MOVE since its
  anchor, so one move is not applied again every week; the macro description does not read the sectors', so a run has no
  circle; a waiting watcher story runs once.
- **The budget.** `SITUATION_WEEKLY_USD` ($10) holds only the event updates (`watch.js`), never a build or a weekly; a
  tree build ($19–36 measured or estimated) spends it alone, so that week's event updates wait. **Decided (Roy,
  2026-11-26):** a SECOND weekly ceiling for builds, rebuilds and weekly runs only, checked before each paid step; a run
  that would pass it stops, the network stays as it was, and the card says so as a gap. The $10 stays the events' own.
  Its amount is set from the first dev build and weekly, with a margin (a guess: about $30 on prod).

## 7. Grading

- A follow-up is graded only if its branch happened: its odds were conditional. Otherwise it is dropped, ungraded, as now.
  Fewer questions resolve, so the 100-question line of the pass rule comes later.
- The scorecard splits starting questions from follow-ups.
- **The macro-alone score** stays, by what a question is about; it is a new series.
- The pass rule does not change.

## 8. Build order and the proof

1. Records (`ends`, `stats.trees`) and the checks below. 2. Read without questions; Join. 3. Stories, Grow, Gaps (schemas
probed). 4. Conditional odds, links, mapping. 5. Limits. 6. Updates. 7. Scorecard and board (the trees drawn; "ends here" shown).

**Checks the code prints:** trees and depth · unhandled answers · follow-ups with a "did not happen" answer · stories with
follow-ups under one side only, and their up and down effects · the same event asked twice · industries by distinct
stories (0, 1, 2, 3+) · cost by step.

| Stage | Saves | Passes when |
|---|---|---|
| Read all 11 sectors | nothing | no near-empty sector; no GNews 429 gap |
| Dry build, no limits | nothing | most large stories branch on both sides; Roy reads the trees |
| Dry build, limits | nothing | calls stay close to the unlimited one |
| Full dev build, one weekly | dev | follow-ups appear, resolve and drop properly |
| Prod build | prod | the same checks |

Cost: a guess of $10–14 a build (dev today $7.79); the dry build measures it.

**Not in this design:** a minimum net size for a call · fading of an answered effect (settled 2026-11-27, §6.0: by events through the follow-ups, never by prices; a lone question is grown, or its path closes) · events from
before the network (dry run 2026-11-25: 10 events changed 27 of 82 calls; left out).

## 9. Decided by Roy (2026-11-25)

1. Every answer carries a follow-up or "ends here" with a reason.
2. The limits of §5 are set after the unlimited dry build.
3. Up to 4 levels.
4. "Macro alone" is a new series; promotion goes.
5. Fewer graded questions, and a longer wait for the pass rule, are accepted.
6. A web search per sector (`webNews.js`, Opus, 5 searches, about $0.41) REPLACES its two GNews topics, and two more replace
   the ten macro ones (Roy, 2026-11-25): the network no longer uses GNews.
   Compared on Health Care: FMP by industry is mostly stock picks; Sonnet 5 is cheaper and thinner. An item is kept only when
   its link is one the searches returned and its date is inside the window.
7. The Nvidia answer of 2026-11-23 is left out.
