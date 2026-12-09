# The situation network, widened: sector layer, company layer, training

> Roy, 2026-11-23. **BUILT 2026-11-23** (§13; first live sector build on dev: 11 sectors, $4.53). It extends `situation-network.md` (the macro network, built and live
> 2026-11-23) and replaces its §7 (companies) with a layered plan. Decisions from the 2026-11-23 discussion
> are in §11; the questions still open are in §12.

## 1. Why

The macro network sees only what its news brings in, and its news is macro and geopolitics. A sector's own
story (drug pricing, FDA pace, bank regulation, power demand) does not reach it, so the sector's industries
are not scored at all. On 2026-11-23, prod scored 54 industries and **none in health care**: no branch on
the board was mapped to them.

| Source today | Asks for | Sector news? |
|---|---|---|
| Federal Register | tariff, export controls, sanctions, subsidy, critical minerals | only through those five terms |
| FMP general news | the whole market, at most 10 a day | only stories big enough for the general feed |
| Defense awards | large DoD contracts | no |
| GNews | 10 macro topics | no |

The fix is a layer under the macro layer, not a bigger macro prompt.

## 2. The layers

```
macro state     → macro trees           ┐
sector states   → sector trees          ┘ ONE network → industry scores
                                            ↓ only the industries the layer above flags (§8)
industry states → company trees → company scores   (the company layer, §8)
```

- Each layer **describes its own level**, reads the summary of the layer above, and **outputs a ranking of
  the level below**.
- The **descriptions** flow down only. The **network** flows both ways (§5).
- Macro + sector together score industries. The company layer (§8) is the company stage the first design
  deferred (`situation-network.md` §7); its sections (exposure, ability to absorb, big money, own story,
  prices, calendar, open questions) carry over unchanged.

## 3. Why separate states (option B), not one bigger state (option A)

| | A: one bigger state | B: macro state + sector states (chosen) |
|---|---|---|
| Prompts | one, everything in it | one macro + one small one per sector |
| The model reads | everything at once | macro alone, or one sector + the macro summary |
| Rebuilt | all of it, every run | only the sector with news |
| Cost | grows with every sector, every run | follows the news |
| A bad answer | spoils everything | spoils one sector |
| Forward test | the macro input changes | the macro input stays exactly as it started |
| Sector → macro | hidden inside one description | through links and promotion, visible and graded |

## 4. The sector layer

### 4.1 Sectors, not industries

- **Described by sector** (GICS: 11). Enough news per sector to be worth a state; a story that hits several
  industries (drug pricing: pharma, biotech, managed care) becomes **one** question, not three.
- **Asked and scored by industry.** A sector state's questions may be industry-specific ("FDA approval pace"
  for biotech, "PBM reform" for managed care), each mapped to the industries it touches.
- **Split a busy industry out** into its own state when it dominates its sector's news or questions
  (likely early: semiconductors inside tech; banks vs insurers inside financials). The same idea as the
  node split (`situation-network.md` §11.10), one level up.

### 4.2 A sector state

| # | Section | Contains | Written by |
|---|---|---|---|
| 4.2.1 | The backdrop | a short summary of the macro state | code (from the macro run) |
| 4.2.2 | Prices | the sector's industries vs the market and each other (`industry_index`) | code |
| 4.2.3 | Its news | the sector's own feed (§4.3), dated, stored with the snapshot | the model |
| 4.2.4 | Its policy and rules | regulation, agencies, court cases, pending rules | the model |
| 4.2.5 | Its calendar | sector dates (FDA decisions, rule deadlines, big earnings, conferences) | code + model |
| 4.2.6 | Open questions | the 1–3 that decide which of its industries win or lose | the model |

The hindsight rule holds: nothing after `asOf`, and every snapshot stores the articles it read.

### 4.3 News per sector

> **Replaced 2026-11-25** (`situation-network-trees.md` §9.6): a web search per sector and two for macro; GNews is
> no longer used. The Federal Register and FMP stay. Kept below as history.

- **GNews:** one or two topics per sector, e.g. health care "drug pricing FDA Medicare", "pharma biotech
  policy". The free plan allows about 100 queries a day; 11 sectors × 2 fit beside the 10 macro topics.
- **Federal Register:** the network's **own** terms per sector (for example drug pricing, Medicare, Food
  and Drug Administration), passed in by the network. Echo's five terms are Echo's and are not changed.
- **FMP:** news on the sector's largest tickers.
- **Triage** wakes only the sector the news touches.

### 4.4 Sector trees and caps

> **Replaced:** the caps by `situation-network-horizons.md` §2 (2026-11-25), then by the tree limits of
> `situation-network-trees.md` §5 (to be set from the dry build). Kept below as history.

- Each layer has **its own cap**: macro stays at 20 open questions; sectors about 2–3 each, about 30 in all.
  Sector questions never push macro questions out, or the reverse.
- The dropped questions are counted and shown **per layer**.
- Settled nodes, dormant branches, signposts, the drift rule and the new-question rule work as in the macro
  layer.

## 5. One network: links in three directions

| Direction | Example |
|---|---|
| Macro → sector (most) | "Fed hikes" raises "biotech funding dries up"; "Brent above $100" raises "airlines cut capacity" |
| Sector → sector | "AI capex keeps flowing" raises "utilities sign data-centre power deals" |
| Sector → macro (rarer) | "regional bank failures" raises "the Fed cuts" |

- The machinery already handles this: links are branch → option, spreading runs until nothing moves by
  more than 1 point (10 rounds at most), and the Monte Carlo draws linked branches together.
- **Fewer, stronger links.** Links are proposed only for new questions against the rest, and only strong,
  explainable ones are kept; otherwise everything nudges everything.
- **Loops** (AI unwind → market falls → AI financing dries up → AI unwind) are capped by the spreading
  rounds, and shown on the board.

### 5.1 Promotion

> **Replaced 2026-11-25** (`situation-network-trees.md` §4, §9.4): promotion goes; a question is placed by what it is
> about from the start, and the stories are written together from the joined state. Kept below as history.

A sector question that starts moving **many industries, or the market question itself**, moves up to the
macro layer (example: Nvidia's governance crisis, 2026-11). It then counts against the macro cap and is updated by
the macro call. The threshold is open (§12).

It keeps its **origin** (the sector it was born in): it is graded, and counted in or out of "macro alone", by its
origin, so the comparison of the layers stays clean (Roy, 2026-11-23).

## 6. Scoring

- Industry scores come from the one network: 5,000 paths through macro + sector branches, as today.
- **Graded per layer**, so the edge (if any) can be located:
  - questions by Brier score, **per layer**;
  - industries against the equal-weight basket, **macro-only vs macro + sector**: the macro-only score is
    computed alongside, from the macro branches alone, for as long as both exist;
  - companies (§8) against their own industry.
- The macro layer's forward test keeps its input, its prompt and its pass rule.

## 7. Cost and the board

- Rough guess: the weekly cost goes from about $1 to $2–3; the $10 weekly cap holds. Only sectors with news
  are rebuilt.
- The Mermaid board gets a **filter**: macro only / one sector with its macro parents / everything.

## 8. The company layer (an industry state per flagged industry; renamed from "the industry layer" 2026-11-26)

> **Updated 2026-11-27 by §8.3** (Roy): every company gets a cheap weekly look in code, only flagged industries the deep
> one; flagging from above is a CALL under the current rule; promotion is gone. Where §8–§8.2 differ, §8.3 holds.

- An industry state is built **only for industries the layer above flags**: a high chance of winning or
  losing, or a would-be entry crossing 30 / 50 / 70%. With 74 industries, perhaps 5–10 at a time.
- It reads the macro and sector summaries, its own news, earnings calendar and price action, and company
  data (Prometheus coverage, the Pythia money data, Proteus' profile).
- Its trees ask company questions ("Does Lilly's GLP-1 share hold?"); its output is company scores.
- Company evidence flows back up as signposts (many companies in an industry missing).

### 8.1 Finding a new theme (Roy, 2026-11-26: open, for when the company stage comes back)

As written above, this layer would mostly MISS a theme that is just starting (example: quantum chips):

1. **Top-down only.** A company state opens only for an industry the layers above flag. A theme starting in a
   corner nobody flagged never gets one.
2. **Flows up only into questions that exist.** Company evidence confirms or weakens a live branch; nothing turns
   "the same new story in several companies" into a NEW question.
3. **Big names first.** If names are picked by size, the small names where a theme shows first are left out.
4. **Industries are too coarse.** A theme sits inside an industry (quantum inside Semiconductors) and barely moves
   its score.

Yet company stories are where a theme shows first: new contracts, launches, capex on a new line, insider buying, a new
competitor, the same words on several earnings calls. Two additions would use that:

- **Theme promotion**, the same mechanism as sector → macro promotion (§5.1): a story found in N companies, possibly
  across industries, becomes a new question with its own odds, even though no layer above asked it. N is open.
- **A wider way in**: besides the flagged industries, a cheap scan of company news and earnings calls for repeated new
  topics chooses some companies by "new story", not only by size.

Open with them: a theme's own level (a named group of companies, below industries) and how it is scored; how hype is
told from a real start (a theme is a question with odds, graded like every other); the cost of the scan.

### 8.2 Flagged from below (Roy, 2026-11-26: open, for when the company stage comes back)

**The gap.** Flagging only from above, the network sees nothing that STARTS in companies until a layer above notices
it: a credit blow-up that spreads (subprime lenders in 2007), a key supplier failing, many companies quietly cutting
guidance in an industry nobody flagged. By then the early signal is gone.

**The fix: a second way to flag an industry, from below.**

1. **Code, no model, every company, every week:** guidance cuts and raises, earnings surprises, 8-K events (defaults,
   auditor changes, layoffs, large contracts), insider buying, credit stress, the price against its own industry.
   Most inputs exist: the earnings calendar, EDGAR filings, Prometheus coverage, the Pythia money data, Proteus' profile.
2. **Added up per industry** against its own usual level ("40% of its companies cut guidance this quarter, 10% usually").
   An industry far from its usual level is flagged from below, whatever the layers above say.
3. **Only flagged companies get a model-written state:** the cost follows what is happening, not the number of names.

An industry gets the company layer when it is flagged from above OR from below. The theme scan (§8.1) runs in the same
weekly check: one mechanism, two uses.

**Signals decide where to look, never what will happen.** The 2026-10 tests found no predictive value in what is known
about companies, fundamentally or technically (the industry-forecasting tests, 2026-10-10); here those signals only open a
state. The forecast still comes from the questions and their odds, graded like every other.

**The loop it joins** (the existing rule: descriptions flow down only, the network both ways, §2 and §5):

1. Flagged from below → industry and company states → new company questions ("Does a second large subprime lender fail
   by June?").
2. **Up by the joined reading** (promotion is gone, `situation-network-trees.md` §4 and §9.4): what the company layer
   finds is read with everything else, and the stories are written TOGETHER, so a story that is really about the whole
   economy ("credit stress spreads") is written as a macro story, by what it is about.
3. **Up by links:** its answers move the linked questions above ("credit stress spreads", "the Fed cuts").
4. **Down by the descriptions:** the weekly rewrite puts what changed into the macro picture as what is undecided (no
   odds, `situation-network-trees.md` §6); the sector states are rewritten under it, and the industry and company states
   read it. New questions further down are asked with it in view.

Guards that already exist: spreading stops after 10 rounds or when nothing moves more than a point; grading by origin
shows whether ideas born at the company level help. **The new risk:** company noise crowding the macro layer with small
stories; the weekly limits of `situation-network-trees.md` §6 hold it.

Open: what "far from usual" is for each signal; how many industries may be flagged from below at once; whether a company
flag may link straight to a macro question (a lender's default raising "credit stress").

### 8.3 The company layer under the trees (Roy, 2026-11-27; DESIGN, not built)

Agreed in conversation, and it updates §8–§8.2 where they differ.

**The premise, as for the whole network.** Roy's 2026-10 tests found no predictive value in what is known today about
industries and companies, fundamentally or technically. So the company layer, like the layers above, does not forecast
from the current state: it uses it as a STARTING POINT (what is the right question now?) and as a GUIDE to where to look
and how exposed each company is. The forecast is what MIGHT happen, as questions with odds, graded forward. (Not a
"priced in" argument: the reason is what the tests found.)

**Who gets looked at: everyone cheaply, only the flagged deeply.**

| Depth | Who | What | Cost |
|---|---|---|---|
| A cheap look | every company, every week | code only, no model: guidance cuts and raises, earnings surprises, 8-K events (defaults, auditor changes, layoffs, large contracts), insider buying, credit stress, price against its industry — added up per industry against its usual level; and the scan for repeated new topics (themes, §8.1) | near nothing: data mostly held already |
| A deep look | only industries FLAGGED | a company reading per company, company questions with odds, follow-ups, links, mapping | the model; it follows what is happening |

An industry is flagged **from above** (a CALL under the rule that holds now: 60%+ on every path AND on the open questions
alone — an answered event cannot flag it), **from below** (far from its usual level on the cheap look, §8.2), or **by a
theme** (one new story in several companies, §8.1). A cap on how many at once (the guess: 5–10).

Why not the deep look for all: the cost would follow the number of companies (roughly $50–150 a week on Sonnet against a
$25 ceiling); where the network makes no industry call there is no direction to sharpen, and company stories one by one
are what the tests found no edge in; hundreds of company questions would crowd the macro and sector ones under the
limits and push scores twice; and the grading would no longer show where an edge comes from. Why not the flagged only
(§8 as first written): blind to what starts in companies (subprime lenders in 2007, a supplier failing, quiet guidance
cuts), to themes starting in a corner, and to the layers above being wrong.

**Where the company questions come from.**

1. **From a branch above, sharpening it** (the role of a follow-up, `situation-network-trees.md` §2, one level down): a
   branch moves an industry; the company questions ask WHICH companies in it gain or lose and how much ("the US strikes
   Iran" hurts airlines → "Does Delta extend its 2027 fuel hedges above 50%?"). The company data gives the SENSITIVITY:
   how much of revenue, costs and debt the branch reaches, and the room to absorb it (base §7.1, §7.2).
2. **From a company's own story**, read from its news, filings, calls, insiders and calendar ("Does Lilly's GLP-1 share
   hold against the oral pills by Q2?"; flagged from below: "Does a second large subprime lender fail by June?").

They follow every rule of the network: answerable by what happens, with a date; asked only about the future (asked_on);
odds, links, follow-ups that sharpen, the limits; a call holds only on what is undecided. A company's score comes from
every path, as an industry's, and is graded **against its own industry** (§6): does the network pick the winners WITHIN
an industry?

**What the data never does:** forecast. Margins, insider buying, price moves are not a reason for "this company wins";
they say where to look and how exposed a company is to a possible event.

**Superseded in §8–§8.2:** promotion (§8.1 "theme promotion") is gone under the trees — a theme comes in through the
joined reading, written with everything else; "a high chance of winning or losing" (§8) is now a CALL under the rule above.

**The shape (Roy, 2026-11-27: C).** A **company part** per opening (below), attached to the one network:

- Its own limit (about 15–20 questions), NOT counted against the network's 130, so companies never crowd the macro and
  sector stories.
- A company question either hangs under a branch of the main network (the sharpening: "the US strikes Iran" → "Is Delta
  hedged?") or stands alone as the company's own story ("Does Lilly's GLP-1 share hold?").
- Scored in the same paths as the main network, so a branch's odds carry into the company questions under it.
- **Company questions move COMPANY scores only**, graded against the company's own industry; they never change an
  industry's score, so the industry test stays what it is. They reach the layers above only by LINKS ("a second
  subprime lender fails" raises "credit stress spreads") and by the JOINED READING (what a part finds is read with
  everything else; a story about the whole economy is written as a macro story, by what it is about).
- A part closes when what opened it ends (its industry is no longer flagged, its theme fades, its event is settled): its
  questions run until answered or end here, then the part is gone — the lone-question rule (`situation-network-trees.md`
  §6.0), one level down.

Rejected: company questions as stories in the one network (crowds the 130, and company effects would feed the industry
scores, counting a story twice in the test); only as follow-ups under industry branches (a company's own story hangs
under no branch).

**What opens a company part (Roy, 2026-11-27): four ways.**

1. **An industry flagged from above:** a CALL under the rule that holds now.
2. **An industry flagged from below:** far from its usual level on the cheap look (§8.2).
3. **A theme** — a unit PARALLEL to an industry, with its own company layer (§8.4).
4. **A single company:**
   - a **big event**, from a short strict list found by code: a default, missed payment or bankruptcy filing; an auditor
     resigning or a restatement; a guidance cut past a set size; a takeover bid or a very large contract; a price break
     far from its industry;
   - or a **surprising event** — unusual FOR THAT COMPANY, against its own history (a topic it never mentioned, an event
     type it never had: a first contract in a new field, a new kind of partner; insider buying, hiring, capex or guidance
     far from its own usual), found by code, then passed by a cheap model TRIAGE (as the watcher's: "is this surprising,
     and could it change who gains or loses, for it or beyond?"). Code cannot judge "interesting"; the triage reads only
     what code found unusual.
   Its part is small (2–4 questions): what happens next to the company, and whether it SPREADS to its peers ("Do other
   regional banks report outflows above 5% by April?"). When the peers show the same, the industry is flagged from
   below and the part folds into the industry's.

Bounds against noise: a cap on how many items the triage reads a week and on the parts open at once; the HIT RATE of
surprise flags is tracked (how many led to questions that moved or resolved meaningfully), and the gate tightens if
surprises prove noise. One weekly pass feeds both: a surprise flags its company; several surprises on one topic flag a
theme.

### 8.4 Themes: a unit parallel to industries (Roy, 2026-11-27; BUILT 2026-11-27 but the company scan's way in and each theme's company layer)

**As built** (services/situation/themes.js, collection `situation_themes`): a live theme is a `T_<words>` row beside the
industries (level `theme`), so the mapping, scores and call rule need no change; the joined reading lists its members and
evidence; the stories call must write a story deciding each (asked once more when none does, on a build or a weekly), and
a story keeps the themes it was written for (`node.themes`) whatever the mapping does. Proposed by one web search
(`proposeTheme`, prompts/situation_theme_propose.md: members checked against the listings, evidence only the searches' own
links inside 120 days), live only on Roy's confirm (admin routes `/api/situation/themes`, at most 10). Its line: the
equal-weight daily returns of its CURRENT members (`themeIndex`; an edit to the members rewrites the past line — a known
limit). The scorecard's `themes` series grades each side against the industries' average, beside the verdict. THE
FINDER (`findThemes`, prompts/situation_theme_finder.md) runs at every tree REBUILD — and since 2026-12-07 every WEEKLY too, its
themes made LIVE at once when reasonable (`themes.liveFound`, building.md §4): every theme worth proposing (no cap since 2026-12-07 — Roy: "I don't want to limit things while developing"; FINDER_GUARD 25 stops a runaway), never one on file,
proposed for Roy (`finderRecord`: proposed / confirmed / dropped / waiting). First five live on dev 2026-11-27: Grid
equipment, Optics in data centres, GLP-1 pills, Satellite broadband, Quantum computing.

**From a user's question (Roy, 2026-11-30: "if it's reasonable it should create the theme and that's it — a bad experience
to be thrown to another place and then confirm and at the end not getting any information").** A group the Forecast mode's
check names and the house does not track (forecast-questions §2 `group`) is proposed by the same web search,
`named_by: 'user'` (`themes.proposeUserTheme`: never one on file again, by code or name; no daily cap since 2026-12-07 (still counted), each a
paid search), and goes LIVE with no confirm when REASONABLE (`themes.themeChecks`): at least 3 listed members, at least 2
dated pieces of evidence from its search, at most half its members in one live theme, room under the 10. It is then
SCORED AT ONCE (`themeNow.scoreThemeNow`, a new run, kind `event`): the network's questions mapped onto it, its OWN story
written (below), its four coverage places asked where empty, the new questions linked, every target scored again — so the
user's answer is the theme's own read. Roy gets a NOTICE (made live, or left proposed and why), not a request; a theme he
dropped is never brought back by a question. There is no screen for themes: they are listed, confirmed and dropped through
the admin routes. Dev 2026-11-30: "Nuclear power companies", 11 members, live and scored in about 3 minutes ($0.48), then
its own story ($1.27).

**A theme's OWN questions (Roy, 2026-11-30).** "Every live theme is decided by at least one story" counts only a question
WRITTEN for the theme (`grow.ownsTheme`: the node's `themes`; this run's question naming it), never one the MAPPING put an
effect on it with — the broad drivers (rates, AI capex) touch every theme, and counting them left nuclear with nothing of its
own asked. A theme without one gets a story about what decides THAT group (its orders, approvals, rules, supply,
milestones, rivals) at the next build, rebuild or weekly, and at once when it goes live from a question.

**Themes from users' questions — the review (2026-11-30, Roy: "only core fixes").** Theme records read and write through the
narrow write (`sourceDb.situationWriteDb`; on prod, dev's network — a read-only connection paid for the search, then
failed, uncounted). The day's three searches are RESERVED atomically before the paid search (`situation_theme_claims`
`day:<date>`, a failed search counting) and the group is LOCKED while it is added (`code:<code>`), so simultaneous
questions neither pass the limit nor add one group twice. Only a USER's proposal goes live on its own (one Roy or the
finder proposed waits for Roy); Roy gets ONE notice a theme (`noticed_on`); a dropped theme's companies under another name
fail the checks (overlap with dropped themes). The scoring step holds the BUSY flag the scheduler respects (a weekly
starting meanwhile would have thrown its paid run away at its save). Axl's `ask_forecast` reads the state first
(`themes.planUserTheme` — deleted 2026-12-07: Axl's turn now OFFERS the theme, axl-analysis-offer.md) and says "being added" only when it is; a group is TRACKED in the answer only when the read holds
its own row.

**A theme is a level of its own, beside the industries:** a named group of companies that may cross industries (Grid
equipment, Quantum, GLP-1 pills). It is **sensitive to what is above**, like an industry, and **has its own company
layer**, like a flagged industry. (Replaces the first idea of a theme as only a company part that reaches the industries
when big — and the two-stage variant, early themes in the company layer, mature ones as industry stories.)

- **Moved by the network above.** The mapping maps every branch to the industries AND the live themes ("Grid equipment
  (theme)", "Quantum (theme)"), with size and timing as for any industry: "the Fed hikes" can hurt a long-dated tech theme,
  "power prices spike" help Grid equipment, a tariff deal move Reshoring.
- **Scored and called like an industry**, over the same paths: chances to win or lose; a call needs 60% on every path AND
  on the open questions alone (`industries.callSide`).
- **Its own questions are stories in the main network** ("Do three or more quantum contracts above $50M get signed by
  June 30, 2027?"), with odds, follow-ups that sharpen, links; they move their theme and, by links, industries. Whether a
  theme is hype or a real start is not judged up front: it is questions with odds, graded.
- **Its company layer:** its member companies get a company part (§8.3): which of them gain or lose within it.
- **Graded against a basket of its members' prices**, as an industry against its index — a new piece of data: a price
  index per theme, built from its members. **Its own series** (like "macro alone"): the industry pass rule is unchanged,
  and the board shows whether the network reads themes better or worse than industries.
- **Overlap:** a company may be in an industry and a theme; it is graded against each in its own series, not counted twice.

**How a theme is named — three ways:**
1. **The company scan** (the cheap weekly look, §8.3): new topics repeating across companies, or a known topic HEATING UP
   (more companies, more often, with substance: contracts, results, money) — counted against its usual level, not only
   first mentions (Quantum on 2026-11-27: not new for IBM and NVIDIA, but accelerating). A private company's news counts
   for its listed owner (Quantinuum → Honeywell).
2. **The theme finder:** a model with web search, weekly (since 2026-12-07; was monthly, at the rebuild): "what new themes are emerging that could
   change which US industries or companies win, with dated evidence?" Like the sector search: only links the searches
   returned, dates inside the window, substance over talk; its hit rate is tracked, so a finder that only repeats popular
   themes is seen. About $0.20–0.50 a month on Sonnet.
3. **Roy names one** directly.

**The first candidates (checked by web search, 2026-11-27):** Quantum (contracts and awards, error correction — early);
Nuclear for data centres (hyperscaler deals; no new one found in November); Grid equipment (transformer lead times of 2–4
years, prices 4–6× pre-2022 — strong); Optics in data centres (transceivers and co-packaged optics ~$26B in 2026, +60%);
Robotaxis and humanoids (Tesla's 8th city on 2026-11-12, Waymo, Zoox); GLP-1 pills (Wegovy pill 3M+ scripts, Foundayo
approved in April); Reshoring (247k jobs in 2025, slow conversion); Satellite broadband (Starlink 13.6M at Q3 2026); Stablecoins
(GENIUS Act rules due by 2027-01-18). Several are already industry stories in the network (power for data centres).

**Open:** membership (the scan or the finder proposes, Roy edits); when a theme starts (named) and ends (dropped, or its
questions all end and nothing moves it for a while); a cap on live themes (each adds a mapping target and a company
part); the theme price index.

**What it can and cannot do for "the next big thing" (said to Roy, 2026-11-27).** It sees early what listed companies say
and do, anywhere, and turns it into odds that are graded — a disciplined, checked view most investors never get. It
cannot see what starts outside listed companies (startups, labs, government programmes, private money) until they talk;
talk is cheaper than contracts and spending, so its questions must test substance; early leaders are often not the
winners; and like the rest it is unproven until graded. Sources where things start earlier (government contracts and
grants, patents, venture rounds, job postings, papers) can be added later, one at a time, if the first scan earns it.

**Open (to decide before it is built):**
- **The flags:** which signals and what "far from usual" is for each (§8.2, and for a company against its own history);
  the big-event list and its sizes; how many companies make a theme (§8.1); how the scan tells a new topic from noise.
- **The caps:** parts open at once (industries, themes, single companies); a part's question limit; the triage's weekly
  reading.
- **The names:** how companies are picked inside a flagged industry (not by size only, §8.1.3).
- **The bridge to trading:** company scores as the natural input to Argus and Mentor — left for after the forward test
  (Roy, 2026-11-27: "leave it now").

### 8.5 The company layer's settings (Roy, 2026-11-27: the seven recommendations; DESIGN, not built)

1. **The cheap look's universe:** the engine's liquid universe (market cap ≥ $300M, ≥ $1M a day traded over 60 days) —
   the companies the industry baskets are built from, so a company is graded against the basket it is in. Code only.
2. **What it counts, first version:** the price against its own industry (industry_index, daily bars); the earnings
   surprise (FMP's calendar, actual vs estimate); guidance raised or cut (guidance8k, from the SEC release — stated in
   about 2 in 5 releases, so partial); 8-K item types from EDGAR (1.03 bankruptcy, 2.04 default triggered, 4.01 auditor
   change, 4.02 restatement, 2.05 layoffs, 1.01 material agreement); insider buying (the engine's insider data). **Topics**
   (the theme scan's "heating up", §8.4 way 1) read the 8-K press-release text, not earnings calls (transcripts: FMP 402):
   the SECOND version, once the signals work.
3. **Far from usual (flagged from below):** the share of an industry's companies showing a signal this quarter in the
   TOP 5% of that industry's own history, with at least 3 companies showing it (a small basket never flags on one name)
   — and, since 2026-11-27 (Roy), at least one company more than that line.
   The history is BACKFILLED (8-K items and earnings surprises, 3–5 years from EDGAR and FMP), so "usual" is known from
   the first week rather than after a year.
4. **The big-event list** (strict, code): 1.03 or 2.04; 4.01 (resignation) or 4.02; a guidance cut; a merger agreement
   (1.01 with merger terms); a 5-day move against its industry beyond 3σ of the company's own (4σ since 2026-11-27, Roy:
   3σ–4σ goes to the triage).
5. **Surprising events:** unusual for THAT company by code (an 8-K item type not filed in 5 years; insider buying after 2+
   years of none; …), then a cheap TRIAGE reading at most 20 items a week (about $0.50) that passes only what could change
   who gains or loses.
6. **Caps on open parts:** industry parts 6 (from above or below; calls from above first), theme parts 5, single-company
   parts 5 (2–4 questions each). The estimate, NOT measured: about $10–20 a week on Sonnet — to be checked against the
   builds ceiling with the first run.
7. **Picking companies in a part:** at most 8, never by size alone (the §8.1 blind spot). Code shortlists about 15 — those
   the cheap look marked unusual first, then the largest for the core; the part's company reading picks the 8 most EXPOSED
   to the branches that opened it (the share of revenue, costs or debt the branch reaches). A theme's shortlist is its members.

**Step 1 built (2026-11-27):** the cheap look, `services/situation/companyLook.js` (`situation_company_look`, one document a
company, ~4.5 KB), run by `scripts/situation-company-look.mjs`; not yet on the watcher. Backfilled on dev the same day:
2,788 companies in ~35 minutes, no model cost — a price reading for all (98% with a z against their own weeks), an
earnings surprise for 95%, a guidance direction for ~900 (617 raised, 60 cut), 8-Ks for 96% (84% from before mid-2022, a
median of 36), insiders for all. FMP is paced (one call every 300 ms: at five workers unpaced, ~380 companies lost data to
429s) and a company with a gap is looked at again the next day. Known: a re-registered filer's 8-Ks start at its new CIK
(ExxonMobil, 2026).

**Step 3 built (2026-11-27, code only):** the flags, `services/situation/companyFlags.js` (`situation_company_flags`, one
document a week), run by `scripts/situation-company-flags.mjs` after the week's look (it waits under 95% looked at). From
below: the 8-K items of 2 and earnings misses and beats — the signals with a backfilled history; guidance, insiders and
price keep none yet, so they flag companies, not industries. "This quarter" = the 91 days to the as-of; the history = the
basket's own 91-day windows stepping back a week, never overlapping it, at least 20. The look now keeps the past earnings'
DATES (a re-look of every company on dev, 2026-11-27) and the last insider buy before the week. Big events: 4.01 and 1.01
are READ (the filing's text): a resignation, not a dismissal; a merger agreement ENTERED (a credit line or an indenture
naming one is not), and which side — `takeover` (it is bought) ranks above `merger` (it buys); one event a company (the
rest ride along); a move counts on a bar up to 14 days old (the engine refreshes its bars on Sundays), once. Surprises:
a first 8-K item in 5 years (on file 3+); the first insider buy in 2+ years, while listed 2+ years (Webull's ticker
carried an older company's buys); an earnings surprise beyond 3σ of its own, ratios clamped to ±100% (Kohl's: 1.76 on an
estimate of −0.0006 read as a 17,606% beat). The first week on dev: 23 baskets from below (12 of them on earnings beats),
35 big events (4 takeovers, 2 mergers, 1 guidance cut, 28 moves of 3σ or more), 7 surprises — more than the caps take.
**Roy, 2026-11-27, both lines changed:** from below needs one company MORE than the top-5% line (Regional Banks had flagged
on 3 of 208); a move is BIG from 4σ, and from 3σ to 4σ a surprise for the triage, ranked last. Then: 7 baskets from
below, 14 big events (7 moves), 28 surprises (21 moves; the triage's 20 trims them). Nothing flagged last week (big or
surprising, riding along too) is flagged again.

**Step 4 built (2026-11-27):** the triage, `services/situation/companyTriage.js` (prompts/situation_company_triage.md), run by
`scripts/situation-company-triage.mjs` after the flags: the first 20 surprises in the flags' order (moves last), each with
its week's FMP headlines and, for a first 8-K item, the filing's own words; ONE Sonnet call (low effort) answers pass /
beyond / why for every item; every verdict is kept on the week's flags (`triage`) for the hit rate. Thin evidence leans
to NOT passing (the code sees the company again next week). First dry run on dev (week of 2026-11-23): 20 read, 8 cut,
7 passed — Five9's acquisition, Goosehead's late 10-Q and Nasdaq notice, VPG's $200M equity programme, Novanta's first
insider buy since 2011, StoneX −24% unexplained, AECOM's $15B India award, Tronox −26% — at $0.026 (the estimate was
~$0.50). Then (Roy, same day): a move with NO headline gets ONE web search for all such moves (prompts/
situation_company_movers.md; only its own links, dates in the window; the cause kept with the verdict) — on dev 4
searched, 1 explained (BellRing: its results and outlook, so no longer passed), $0.154 for the week with the search; and
preferreds and notes leave the company layer (`isCommon`: 43 of 2,788, each carrying its parent's market cap — they are
still in the ENGINE's baskets, not touched here). Re-run: 2,745 companies, 7 from below, 14 big, 27 surprises, 8 passed
(Bill.com's take-private now passed for its peers).

**On the schedule (2026-11-27):** `services/situation/companyWatch.js`, its own 10-minute loop beside the network's
(monitoring/situationNetwork.monitor.service.js), on with SITUATION_COMPANY=true (and the network): from Monday 06:00 UTC
the look, one piece a tick, until every company is fresh; then the flags; then the triage, inside the builds' weekly
ceiling (its cost counted in `spentThisWeek` 'builds'); then once a day a piece for the gaps. Unset on prod.

### 8.6 Step 5, the company parts: the plan (2026-11-27; PLAN, not built — decisions marked ▶ are Roy's)

**Where it runs.** ▶ In the company tick, after the week's triage, against the network's CURRENT head (its nodes, links
and calls as they are): its own records, so no network run, the 130 limit or the industry test is touched. (Rejected:
inside the network's weekly — it would tie the company week to the network's 7-day clock and enlarge every weekly run.)

**1. Which parts open (code), in cap order.** A part is keyed by what opened it:
- `ind:<basket>` — at most 6: industries CALLED from above first (strongest first), then flagged from below (the flags' order);
- `theme:<code>` — at most 5: the live themes;
- `co:<symbol>` — at most 5: big events (BIG_KINDS order), then the triage's passes (`beyond` first).
A part already open stays open (it keeps its place under the cap); a new one takes a free place only.

**2. The shortlist (code), about 15 a part.** An industry: its basket's companies the cheap look marked this week (a big
event, a surprise, or showing a flagged signal) first, then the largest by market cap. A theme: its members. A single
company: the company and up to 6 peers in its basket, the largest first (for "does it spread?").

**3. The company reading (one model call a part, Sonnet).** It reads what opened the part — the branches and paths behind
a call (questions and odds), the flagged signal and who shows it, or the event with the triage's reason and its evidence
— and each shortlisted company's look facts (price against its basket, earnings surprise, guidance, insiders, this
year's 8-K items) and FMP profile. It picks at most 8, the most EXPOSED to what opened the part (the share of revenue,
costs or debt it reaches, and the room to absorb it), each with one exposure line, and writes the part's questions:
- under a branch of the main network (`given`: its node and option — the sharpening) or standing alone (the company's
  own story); a single-company part writes 2–4, one of them whether it SPREADS to the peers;
- every network rule: answerable by what happens, dated, about the future only (asked_on), no "beats the market";
- an industry or theme part ≤ 15 questions (its own limit, outside the 130).
Then the existing calls, unchanged in kind: odds (odds.giveOdds), the mapping onto the part's picked companies as
targets `C_<symbol>` (industries.mapBranches with the companies as its "industries"), and the links UP to the main
network's questions (odds.storyLinks).

**4. Scoring (code).** ▶ Company scores come from company questions ONLY (main-network branches are not mapped to
companies: the sharpening questions under them carry the branch, and an industry story is never counted twice). One
sampling of the head's nodes and links PLUS the live company questions and their links (industries.scoreIndustries, the
company effects only) → a row per picked company; a company CALL under the same rule (60% on every path and on the open
questions alone). Kept weekly, per part.

**5. The weekly after (code + model).** ▶ First version WITHOUT follow-ups: each week, the resolution review of the
part's due questions (outcomes.reviewOutcomes) and fresh odds on that week's company headlines; follow-ups that sharpen
(grow) come in a second version, once the first parts have been seen. **Built 2026-11-29: §8.8.**

**6. Closing.** ▶ An industry part closes after 2 weeks in a row neither called nor flagged; a theme part when the theme
is dropped; a single-company part when its questions are all answered or ended. Its questions run on until answered or
"ends here" (the lone-question rule, trees §6.0), then the part is gone.

**7. Grading (code).** Company calls against their OWN basket (the company's return minus the basket's) at 63 and 126
trading days, a `companies` series on the scorecard beside the verdict, never in it; and the triage's hit rate (how many
passed items led to questions that moved 15+ points or resolved).

**8. Records.** `situation_company_parts` (key, opened_on, status, shortlist, picked with exposure lines, the why),
`situation_company_nodes` (the questions: part key, `given`, options, effects on `C_` targets, links), the weekly
company scores on the part.

**9. Cost (an estimate, to measure).** About $0.60–1.00 a NEW part (the reading and questions, odds, mapping, links on
Sonnet), so the first week with ~16 parts ≈ $10–16; later weeks only new parts plus the review and odds ≈ $3–6; inside
the builds' weekly ceiling (the company tick checks it before each part, as the triage does).

**Roy, 2026-11-27: the four ▶ decisions as recommended.** 5a–5c BUILT (`services/situation/companyParts.js`, prompts
situation_company_reading.md and situation_company_map.md; not wired, nothing saved). The DRY RUN on dev (head
run_f5a52c02, the week of 2026-11-23; Sonnet, one run per call as the test model does): 54 openings, 16 parts under the
caps (6 industry calls — Mortgage REITs, Homefurnishing Retail, Home Furnishings, Homebuilding, P&C Insurance, Heavy
Electrical; the 5 themes; 5 big events — CrowdStrike, EagleRock, Insmed, Zscaler, Shoe Station; no triage pass found a
place), 105 companies, 119 questions, 18 company calls, **$1.85** (the estimate was $10–16; prod's Opus and full runs
would cost more). Found and fixed in it: the company mapping lacked the industry mapping's rules (from the answer date;
as worded; only what a branch ADDS) and mapped "nothing happens" answers — 26 such effects, the off-price retailers
"called" on "none of them cuts guidance"; now 12; questions restating their branch ("the Fed hikes AND Lennar's orders
fall") 8 → 1; single-company parts had no branches (now their basket's paths). Seen once: a whole part's odds uniform —
the shared odds combiner (network.combineRuns) gave equal odds to a run whose keys match none; fixed (Roy, 2026-11-28):
such a run counts as no answer, and a question no run answers is dropped. Up-links are kept but NOT yet applied to the
main network's odds (§8.3 says they should; left for later, Roy). *(Replaced 2026-12-03 by §8.9: links to every live
question, applied both ways.)*

**5d BUILT 2026-11-28** (`companyParts.reviewPart`, `closeVerdict`, `dropFallen`; `runParts` is the week; on the
company tick after the triage, inside what is left of the builds' ceiling, its cost counted there). The weekly of a part
is the network's own update call (prompts/situation_update.md and its schema, unchanged) over the part's live questions,
with its picked companies' FMP news since the last review and a header: only moves, answers and the due questions are
applied (a new question or option the model writes is listed as skipped: v1); answers pass the resolution check
(`before_asked` refused). No news and nothing due: no call. A company question whose main branch was answered another way
is dropped (propagate.dropOrphans). Closing as in 6: an open part that closes frees its place; its live questions run
on (reviewed, not scored, no calls); when none is left the part is `gone`. A part closed and still running is not
opened again until it is gone. Live check on dev (4 of the dry run's parts, real news, Sonnet): 12–20 articles a part,
2 questions moved, nothing answered or skipped, **$0.08** in all. Roy, 2026-11-28: a company question whose main
branch is MISSING from the head (a fresh build gives new ids) stands alone (`was_under` keeps the old branch), not
dropped (**superseded 2026-12-07, one-source.md §2.6: the main network's rule on every layer — a follow-up whose branch is
gone goes with it, dropped, never graded**); an ANSWERED company question's effect counts until its window ends (v1 grows no follow-ups, so the lone rule's
"grow it or close it" waits for follow-ups). Follow-ups in the company layer: after everything else is seen to work
(Roy, 2026-11-28). **Superseded 2026-11-29: the follow-ups are BUILT, with an earnings question in every part (§8.8).**

**5e BUILT 2026-11-28** (`companyGrades.js`; scorecard `companies`). Each week's company CALLS are frozen in
`situation_company_calls`, one a company a week (`<week>|<symbol>`; a company in two parts once, both named), with
its basket. On the company tick (after the parts) every call 88+ days old is graded at 63 and 126 trading days: the
company's return minus its basket's (industry_index), the EDGE on the call's side (a lose call's is minus the
excess), STORED — the engine keeps ~280 daily bars a company, so it is graded while they are there; a call whose start
bar rolled off is `lost`, counted. The scorecard's `companies` (beside the verdict, from SITUATION_TEST_START when
set): the weekly mean edge (one number a week, as the industries' spread, so a busy week does not inflate t), win and
lose apart; and the triage's hit rate — single-company parts with a question that moved 15+ points from its first odds
(`first_p`, kept at the build) or was answered, the triage's passes beside the big events', with every pass counted.
Not graded: the far window's company calls (none is frozen yet). Prices checked 2026-11-28: daily_prices_recent is
split-adjusted (35 of 35 splits in the last year show no jump on the split day), so a split is never graded as a move.

**5f BUILT 2026-11-28** (GET /api/situation/companies → `companyParts.listParts`; the board's COMPANIES tab, FE
SituationPanel). The week's company calls in one line; each part open or still running (industries, themes, single
companies; open first) with what opened it, its dates and open questions, a table of its companies (exposure, wins,
loses, call); opened, the why and its questions — under their main branch ("If … → …"), answered ones marked, the
odds with where they started when they moved, and who each option moves. The scorecard tab: the company calls'
series and the triage's hit rate, beside the verdict.

**10. The order of the work.** 5a parts and shortlists (code) → 5b the reading, questions, odds, mapping and links →
5c scoring and the records → a DRY RUN on dev (measured, shown to Roy before anything else) → 5d the weekly review and
closing → 5e the grading series → 5f the board (a Companies section: the open parts, their companies and calls, their
questions).

Already settled: company scores graded against the company's own industry, their own series; company questions reach
the layers above only by links and the joined reading (§8.3).

**The RELATIVE mapping (Roy, 2026-11-28; BUILT, replaces decision 4's "company questions only").** The reason for
"company questions only" was that a main branch moving a whole industry cancels out of a grade against that industry.
It holds only for the AVERAGE company: on "the Fed hikes" BXMT (floating-rate loans) does better than Mortgage REITs
while AGNC does worse, and on a quantum milestone a pure-play does better than its GICS industry, which hardly moves.
So (companyParts.mapPart):
- every company effect is RELATIVE TO THE COMPANY'S OWN INDUSTRY — up = better than its industry, down = worse — the
  way its calls are graded (prompts/situation_company_map.md);
- the main branches behind a part (partBranches' questions, every option) are mapped onto its companies in the same
  call, marked `[network]`; a company that moves WITH its industry gets nothing (the usual answer). A branch a company
  question of the part hangs under is not mapped (that question carries it: nothing counted twice);
- kept on the part as `network` [{ node_id, option, effects }]; scoreParts adds them (a company in two parts takes a
  branch's effect once).
Dev (the 16 saved parts mapped again, $0.58): 6 of 16 parts had network branches that set a company apart (35
effects; e.g. a 50bp hike: ARR, ORC, AGNC down, BXMT up; US rigs: HAL with them, SLB against; tariffs: SHOE, GAP, URBN
down against off-price). Calls 15 → 11: gone CVCO, POWL, CIEN, ZS, SHOE, new HCI — the relative wording and the
mapping run again (two runs must agree), not separable without a repeat. The theme parts had no network branches: dev's
network was built before the themes were live (no theme rows). No minimum of questions for a company call (Roy:
not yet; follow-ups come after everything works — built 2026-11-29, §8.8).

### 8.7 Beyond industries: the market, scenarios, a theme heating up (Roy's three questions, 2026-11-28; PLAN, not built — ▶ Roy's)

**1. The market (SPY, QQQ, IWM).** Today no score stands for the market: the macro branches push industries one by
one, and the industry test (long − short) cancels the market's own move by design.
- Three targets beside industries and themes (`M_SPY`, `M_QQQ`, `M_IWM`), described (what each holds, its tilt: QQQ
  the large growth and tech names, IWM small caps, rate- and credit-sensitive), mapped by the same call and scored
  over every path; a call by the same rule.
- Graded as their OWN series: ▶ against cash (each call's return, a lose call's minus it) at 63 and 126 trading days,
  beside the verdict, never in it (the test's targets are declared before its start).
- Lines: the engine's daily bars for the three ETFs (to check: they are in daily_prices_recent; else FMP), graded and
  stored as the company calls are.
- About a day. It feeds the scenario read (3).

**2. The scenario read: "what if China blockades Taiwan?"** The pieces exist (a story's tree, its follow-ups and links,
dormant options with signposts, early warnings when they fire); the plain chain is never written.
- Pick any branch (a question's option): code fixes it as HAPPENED and re-scores over every path — industries,
  themes, the market (1), the companies in the open parts — beside today's numbers: what moves, how much, through
  which follow-ups and links (the paths that carry it).
- One short model call (Sonnet) writes the chain in plain words: "if this, then these follow and these industries are
  hit, because …", from the paths only (no new facts).
- A weekly WATCH LIST on the board: the dormant branches whose fixing moves the most, and any whose signpost moved
  this week, each with its chain in a sentence.
- ▶ On the board only, or also for Axl ("what happens if …?" answered from the read).
- Code over what exists, plus one cheap call a read; about two days.

**3. A theme heating up ("something is going on in quantum").** Today a theme is proposed by the web search at a
rebuild; nothing says WHY NOW or HOW HOT, and heat spread across industries is not seen.
- Weekly, code: per live theme, how many members this week's company flags marked (big events, surprises, signals),
  against the theme's own history (the from-below rule on a theme: its top 5% + 1 member); above it, a HEATING UP line
  on the theme (who, which filings, which moves).
- The company scan feeds the theme finder: clusters of flagged companies across industries with a common topic (from
  their 8-K text and profiles) are proposals, beside the web search; Roy confirms as now.
- ▶ Does a theme heating up open its company part ahead of others under the caps?
- Needs a few weeks of company flags for the theme's own history; about two days.

**Order (recommended):** the market (1) → the scenario read (2) → theme heat (3), after the relative mapping and before
the company follow-ups (all three were built first; the follow-ups followed on 2026-11-29, §8.8).

**Roy, 2026-11-28 — DECIDED:**
- **The market** against CASH (each call's own return; a lose call's minus it), its own series beside the verdict.
- **A CASH grade beside every grade** — industries, themes, companies: the call's own return next to its relative one
  ("+3% against its peers, +7% in absolute terms"). The relative grade stays the test (a cash grade mixes the market's
  direction into every call); the cash one answers "did following the calls make money?".
- **Who sees what:** the network runs on the admin side only; today's board stays Roy's and Marce's (the allow-list).
  Plain users get their own screen, to be designed (the UI talk), and talk to Axl about it. So the scenario read is
  built now as an engine and on the board; users reach it through Axl with their screen, not before.
- **The network FLAGS things itself, weekly, stored** (how they are shown — to Roy now, to users later — is the UI
  talk). Five kinds, each with what moved it and its chain in plain words:
  1. **a big move without a call** (Roy: "20% buy → 40% buy in a week is a big jump though it is no call"): an
     industry, theme, market target or company whose chance to win or lose moved ≥ 15 points since last week, called or
     not — "moving toward a win / a loss" — with the questions and branches whose odds moved it;
  2. a macro branch whose odds jumped (≥ 10 points in a week) and whose fixing moves many targets;
  3. a dormant branch whose signpost fired (the early warning, as a flag);
  4. a theme heating up (3);
  5. an industry flagged from below (the company flags).
- **A theme heating up opens its company part first** among the themes under the caps (the caps unchanged).
- **The order:** market targets → the cash grades → the scenario read and the flags → theme heat.

**1 BUILT 2026-11-28 (the market)** — `services/situation/market.js`: `M_SPY`, `M_QQQ`, `M_IWM` (level `market`) join the
targets beside the industries and themes on a tree network (treeBuild, the weekly's targetsOf), described for the
mapping (exposure.exposureLine); the mapping prompt (situation_industries.md, THE MARKET) maps them only on branches
that move the whole index, by the index's OWN move, and they do not take the industries' 8 places a branch
(industries.shapeEffects). Out of the industry test (scorecard.callsOf) and of the company parts (companyParts.openers);
their own series `market` against cash (marketCallsOf, cashSides) over lines from the router's daily bars
(marketIndex: the engine keeps none for ETFs; checked on dev: 376 days each to 2026-11-27). The board: "The market"
above the industries, and its line on the scorecard. KNOWN: a question is mapped onto a target only when it is new or
changed, so the current network maps NOTHING onto the market (nor onto the themes made live after its build) until a
fresh build — open, Roy.
**2 BUILT 2026-11-28 (the cash grades)** — scorecard `cash`: industries and themes (cashSides over their own lines:
win calls' mean return, lose calls' minus theirs) and companies (companySeries `cash`: the company's own return on the
call's side), beside the relative grades, which stay the test; on the scorecard tab in one line.
**3 BUILT 2026-11-28 (the scenario read and the flags).**
- `scenario.js`: any branch FIXED as happened (propagate.resolve + dropOrphans), every target and the open parts'
  companies scored again beside today's (movedTargets: ≥ 5 points), the chain it sets going (chainOf: its own effects,
  the follow-ups now standing, the links out of it), ONE Sonnet call (prompts/situation_scenario.md) writes it in 3–6
  sentences and up to 3 things to watch, from those numbers only. Kept per head run and branch
  (`situation_scenarios`). POST /api/situation/scenario; the board: "What if it happens?" under each open question.
  Dev: ~6 s of scoring; "the US-China truce lapses and tariffs rise" (30%): Semiconductors lose 31% → 99%, Apparel,
  Chemicals, Tech Hardware; Metals & Mining and Insurance gain; GAP, URBN, SHOE among the companies; $0.009. It also
  SHOWS the mapping's faults: "the Fed hikes 50bp" makes mortgage finance look better than 25bp (most of its loss sat
  on the 25bp branch, the 50bp one carries fewer effects) — a scenario read is a way to check the mapping.
- `flags.js`: weekly after each scheduled run (watch.js), stored (`situation_network_flags`), its cost on the builds'
  side; the five kinds — move (≥ 15 points since the run ≥ 6 days before, called or not, with the branches whose odds
  moved it; the companies from the parts' `scores_prev`), jump (≥ 10 points, ≥ 4 targets or the market), woken, heat,
  below (names from the engine's GICS rows: companyLook.readBasketNames) — ONE Sonnet call writes a line each
  (prompts/situation_flags.md). GET /api/situation/flags; the board: "The network's flags" on the Updates tab. Dev:
  7 from below, $0.006; no move or jump yet (no run 6+ days older on dev).
- Users and Axl: not yet (the UI talk).
**4 BUILT 2026-11-28 (theme heat).** `companyFlags.themeHeat`: the from-below rule with a theme's members as the
basket — each member's own five years of filings and reports, so a theme has its history from the first week, across
the industries its members sit in; stored on the week's company flags (`heat`). A heating theme opens its part FIRST
among the themes (companyParts.openers, source `heat`, said in its opening); a `heat` flag; and the theme finder gets
the company scan's LEADS (themes.themeLeads: big events, the triage's passes, the heating themes) beside its web
search, as leads, never as evidence. Dev: no theme hot this week; run back to 2026-08-15 it finds Quantum computing
(earnings misses at 6 of 9 members against a usual top of 50%).

**Roy, 2026-11-28 — two fixes, BUILT.**
- **New targets mapped once** (update.newTargets / addEffects): a question is mapped when it is new or changed, so a
  target added later (the market; a theme made live after the build) had no effect anywhere. The weekly (and the
  rebuild) now maps the existing questions onto such a target ALONE, once; runs carry `mapped_targets` (a build: every
  target). Dev, in memory: 8 new targets (5 themes, the 3 indices), $0.40, ~2 minutes.
- **Degrees** (industries.fillDegrees; prompt rule 9): two answers of one question that are the same words with
  different MAGNITUDES (25bp / 50bp, a 10% / a 25% tariff — never dates) are degrees: every target the smaller moves,
  the larger moves too, the same way and at least as much (copied when missing, raised when smaller). Applied at the
  build, at every update (so an old network is repaired), and in the company mapping. Dev: 6 effects on 3 questions
  (the 50bp hike now has mortgage finance down, as the 25bp has).
- **Found by the remap — OPEN (Roy):** the market is mapped on far more branches than "most branches move none" (dev:
  SPY 46, QQQ 47, IWM 61) and all three come out CALLED TO FALL (72–80%). The questions are mostly about shocks, a
  shock's branch moves the market down and its "nothing happens" branch moves nothing, and the market's usual drift up
  is in no question — so an absolute target leans to "falls" by construction. The industries are spared by being
  graded against their average; the market is not.
- **Roy, 2026-11-28 — DECIDED: leave the calls as they are, graded against cash; label them; tighten the mapping;
  look at the cash grades after 3–6 months.** BUILT: the prompt maps the market ONLY on market-wide answers, the good
  side too; a code guard (industries.marketOnlyWide, MARKET_MIN_REACH = 4) keeps a market effect only on an answer that
  also moves 4+ industries or themes, at the build and every update. Dev, in memory: market branches ~50 → ~30, a
  third of them now pushing up; the lean stays (SPY down 61%, QQQ 83%, IWM 83%) — partly the network's own view (it
  gives a 25bp December hike 94%). The board and Axl say "pushed up / pushed down by the network's events", never the
  chance the price rises or falls.
- **2026-12-09 — the 4-industry guard REPLACED (Roy: "Let's try it").** The prompt puts a market-wide answer on the market
  and few industries, so the count deleted the market's core drivers (the Fed, jobs, spending, inflation: 57 of the 71
  likeliest answers moving the S&P) and the rest leaned down 2 to 1 (S&P near 62/38 → 34/63 after one update). Now one
  step every path scores through (industries.scoreReady: degrees filled, then ONE SET — an answer moves all three
  indexes or none, part of the set cut; services/situation/sets.js), and the noise it was for is a prompt rule
  (situation_industries.md, THE MARKET: an answer that restates the market, a plumbing item, one company or industry).

### 8.8 The company follow-ups and the earnings question (Roy, 2026-11-29; BUILT)

Roy: "let's do the companies follow up, making sure that at least one of the questions asks about earnings results
prediction." His four choices (2026-11-29):

1. ~~**What grows: answered + live, in the room.**~~ **DELETED 2026-12-05** (prometheus-company-layer.md §11: the parts write
   nothing of their own — the house analyst writes a covered company's questions). Was: Once a week (`grown_on`), for every OPEN part that does not close
   this week on its own terms (a quiet industry, a theme gone): its ANSWERED questions with nothing under the answer
   first (the lone-question rule, trees §6.0, one level down: grow it or close it), then its live answers with nothing
   live under them and no `ends`, by chance × impact, at most 10 a call, below depth 3 inside the part (counted from
   its first question still open). At most **2 follow-ups an answer**, never past the part's own limit (15 / 15 / 4).
   One Sonnet call a part (~~prompts/situation_company_grow.md~~): follow-ups that sharpen WHICH of its companies gain or
   lose, or `ends` with a reason. Then the part's usual chain on the new questions only: the network's odds (their
   chain shown), the mapping onto the part's companies (`mapPart`, relative to their industry), the links.
   ~~`services/situation/companyGrow.js`~~ (`growPart`), called by `runParts` after the review, BEFORE the closing — so
   a single company whose questions are all answered grows what comes next, or closes.
2. **The earnings rule: every OPEN part keeps a live earnings question, always.** Two kinds
   (`services/situation/companyEarnings.js`; a node's `earnings.kind`):
   - **`eps`: EPS against the consensus, WRITTEN BY CODE.** The most exposed picked company (a single company's own
     first) whose next report falls within 120 days with a consensus in FMP's earnings rows: "What EPS does X report
     in its results due about <date>, against the $c consensus?", three answers (beats by more than the band /
     within it / misses), the band 5% of the consensus and never under 2 cents. Due 7 days after the report. Written
     at the build (`buildPart`) and at the weekly when the part has none live (the next quarter after an answer). The
     odds read the company's own past surprises (`surpriseLine`). It sits BESIDE the part's limit, never in it, and
     never keeps a single-company part open by itself (`closeVerdict` counts `ownLive`).
   - **`story`: what else the report shows that the story turns on** — a segment's revenue, a margin, orders or
     backlog, a unit count, the year's guidance — with its number, written by the model: the reading asks for at
     least one, and the weekly grow asks again when the part has none live and there is room.
3. **How they are answered: mixed.** `eps` by CODE from FMP's actual (the reported row nearest the report date, from
   20 days before to 45 after; measured against the consensus IN the question, not FMP's later one), first thing in
   the week (`resolveEps`, `resolved.by: 'code'`); missing 45 days after the report date, it is DROPPED (never
   graded, named as a gap) and the next week writes the next report's. The weekly
   review may MOVE an EPS question's odds on news (a pre-announcement) but its `resolves` and `due` on one are dropped,
   and an EPS question's date alone calls no review. `story` by the usual review and resolution check.
4. A model's own EPS-against-the-consensus question (reading or grow) is dropped (`asksEps`): code's is the one.

**The bug hunt's four, fixed (Roy, 2026-11-29: "fix all"):** (1) the scorecard's triage hit rate leaves the EPS
question out — it is answered after every report, so it said nothing of the triage; (2) ONE REPORT, ONE QUESTION: a
company with a live EPS question in any part (house or a user's) is skipped by the next part (`epsTaken`), so its
company score never counts one report twice — a part whose every reporting company is asked elsewhere has none of
its own (named as a gap); (3) about HALF the week's budget for the follow-ups (`GROW_SHARE`): no part is grown once
the week's spend (the reviews included) reaches half the budget, so the last one grown may pass it, and the rest is
kept for the week's new parts; (4) an EPS question with no reported EPS 45 days after its date is DROPPED (never
graded), and the next week writes the next report's.

**The QA/CR/docs cycle's eight, fixed (Roy, 2026-11-29: "Go"):** the scorecard now READS `earnings` (its projection
left it out, so fix (1) did nothing outside the tests); a single company's EPS question is about IT at the build as at
the weekly (`ownFirst`: the reading may list a peer first); a single company whose grow FAILED or was skipped by the
budget is kept open that week, not closed for having nothing live; only OPEN parts' EPS questions take a company (a
closed part is scored nowhere); a part is not built on its EPS question alone; old bare-number EPS history is skipped
in the odds' line (no "NaN%"); `asksEps` drops only EPS against a consensus or estimate (a guidance question saying
"as management expects" stays); the grow's odds are asked ONCE MORE when they come back empty (dev: the Mortgage
REITs' grow lost its week to it). Also stated: a live EPS question's answers are not grown; once answered, what follows
is (through the lone-question rule).

Live check on dev, 2026-11-29 (nothing saved; Sonnet, real FMP): CrowdStrike's part, full at 4, got only its EPS
question (beats 50% / in line 37% / misses 13%); Mortgage REITs (10 live) grew 4 follow-ups under live answers (one a
story question: AGNC's Q4 economic return) plus AGNC's EPS question, and ended 6 answers with reasons; **$0.12 for the
two**. Not yet seen: a follow-up under an ANSWERED company question (none answered on dev yet), an EPS question
answered by code on real data (the first reports fall in January).

### 8.9 One network across the company layer (Roy, 2026-12-03; BUILT)

Roy: "I want links to be possible between companies paths and all other branches." His choice: **all ways, applied**.
Until now a part's questions were linked only to the few main questions behind the part, and those links moved the
company scores alone; on dev, 2026-12-03, 83 part links held ONE between a company question and the main network.

1. **The candidates: every live question.** A company question is linked when it is written (the build, the weekly
   follow-ups, the contract, a user's company question) against EVERY live main question and every live question of the
   other parts (`companyParts.linkCandidates`) — the network's links call, both directions. A main question written later
   is linked to the company questions once, in the company tick (`companyParts.linkNewMain`: the live main questions no
   part links to and never asked — recorded in `situation_company_mainlinks` — the newest first, at most 40 a week
   (MAIN_LINK_CAP: after a full build all ~300 are new, and one call cannot answer them all), one call, only a link with
   exactly one company end kept). A link stays with the part holding its
   company end (`part.links`); a run never holds a link to a company question.
2. **Applied both ways** (`services/situation/companyNet.js`). Each side moves only its OWN nodes and reads the other as
   fixed sources (anchors stripped; propagate leaves a node with no anchor as it is):
   - the MAIN side — the weekly update, Roy's override and reopen, a theme added now, a user's question saved — spreads
     its nodes with the running parts' questions beside them (`spreadSide`), so a company question that moved since a
     main node's anchor pushes it along the link (propagate's rule, unchanged); and scores the industries with the company
     questions DRAWN beside the network (`scoreWithCompanies`): drawn FIRST (the sampler walks the nodes in order, and a
     link acts in a sample only when its source was drawn before its target) and from their OWN random stream (`beside`),
     so with no link the scores are exactly the old ones; their own effects are on `C_` codes and never reach an
     industry; the macro layer's scores stay over the main network alone;
   - the COMPANY side — `runParts`, after the reviews, the follow-ups, the new parts and the main links — spreads the
     parts' questions with the main network fixed (5g): a main branch, or another part's question, that moved since a
     company question's anchor pushes it. A company question is anchored when its numbers are set (a review's move, a new
     question) and, once, when it has no anchor (none had one before).
   A link counts from the next anchor of its target (layers.anchorLinks: from NOW for a link the anchor does not know), so
   switching this on moved nothing on the day (dev: 0 changes). A loop through both sides closes one step a week.
3. **What it costs and what it changes.** The links call reads ~415 questions (dev: 296 main + 119 company) — **$0.11 a
   call** on Sonnet (QUBT's dry run), against a few cents before; one a new part, one a grown part a week, one for the
   week's new main questions. On dev's run, with the company questions drawn beside it, 0 of 162 rows differ (the first
   cut shared the random stream: noise of median 0.6 points, one near call flipped on the 60% line — fixed by `beside`).
   Seen, not changed (older than this): the sampler orders by parent only, so a link between two main questions acts in
   the sampling only when its source comes first in the run's node order (propagate, which moves the odds, is not
   affected).
4. **Where it does not reach:** a full build (new node ids; the parts' follow-ups under the old ones are dropped, `dropFallen`), the scenario
   read (scenario.js scores the head alone), the Forecast view's reads (they show the run as saved).

### 8.10 The company contract: up and down for every picked company (Roy, 2026-12-03; BUILT)

Roy: "I want the up and down questions in companies" — for **every picked company**. The coverage contract
(situation-network-coverage.md) one level down (`services/situation/companyContract.js`, prompts/situation_company_contract.md):

1. **The places.** Every company a part picks holds four: a path that can make it WIN and one that can make it LOSE against
   its own industry, by a MEDIUM or LARGE effect, NEAR (starts within 6 months) and FAR (6–24). A path is a live question
   of the part, or a main branch mapped onto it (`part.network`). Its odds do not matter: what is ASKED.
2. **One pass** (`fillCompanyContract`) at a part's build (after the mapping, before the links) and at its weekly grow
   (after the follow-ups, so what they fill is not asked twice): nothing empty → no call; else ONE Sonnet call answers every
   empty place — an EXISTING question of the part, a NEW one, or QUIET with a reason; the new questions get the network's
   odds (their chain shown), nodes and the company mapping (`mapPart`, relative to the industry); a claim the mapping did
   not bear out is MAPPED SMALLER, held while that mapping holds (coverage.heldSmaller).
3. **Beside the limit.** Contract questions are marked `contract: true` and sit beside the part's own limit, as the EPS
   question does (`ownLive` leaves them out): at most 4–6 a pass (CONTRACT_NEW) and 8–12 live (CONTRACT_LIVE).
4. **Quiet is held 28 days** (QUIET_DAYS) — a departure from the network's contract, which asks a quiet place again every
   weekly: a part's weekly would pay a call a week for the same honest quiet. **Confirmed by Roy, 2026-12-03.**
5. **The record** on the part: `contract: { on, places, filled, empty, quiet, smaller }`.

Dry run on dev, 2026-12-03 (co:QUBT, 4 picked: QUBT, ANET, DELL, HPE; Sonnet; nothing saved): 12 of 16 places empty → 3 new
questions (a QUBT financing above $100M by Dec 2027; two hyperscalers raising 2027 capex; Dell's AI-server margin above 8%),
2 places filled, 10 judged smaller by the mapping; **$0.056, 28 s**. Found and fixed in it: the model wrote `about` as the
places' codes ("C_QUBT"), so every question was dropped — now read as symbols, and the prompt says so.

## 9. Training

The LLM's weights stay fixed. The layer around it trains, in the order the data arrives:

| # | What | Learns from | Needs |
|---|---|---|---|
| 1 | **Calibration** — a correction curve on the model's probabilities | resolved questions: what we said vs what happened | a few hundred resolutions |
| 2 | **Industry effects** — measured sizes replace the mapping's guessed buckets | real industry moves after a branch happened | each branch that resolves |
| 3 | **Link strengths** — strengthen links that held, weaken or drop the rest | linked questions resolving together | pairs of resolutions |
| 4 | **Memory** — past resolved questions as base rates in the prompt (retrieval, not training) | the resolution log | from the start |
| 5 | **Roy's overrides** — more or less weight on his calls by question type | override vs model vs outcome | overrides that resolve |

- **Slow data.** About 5–10 resolutions a month on the macro layer; the sector layer adds questions and
  speeds this up. Calibration means something after 6–12 months.
- **Recent data counts more** (a rate-hiking year misleads a cutting year).
- **Only stored snapshots** are training data (the hindsight rule).
- **Each trained piece is tested forward** before it is switched on.
- **Recorded from day one** (most already is): every probability with its run and date, every resolution,
  every link and its shift, every branch's mapped effects, every override, and the industry prices at
  call and at grading.

## 10. What is ours (if it works)

- **Easy to copy:** the idea, the architecture, the prompts. Prediction markets (Kalshi, Polymarket) already
  price many of the macro questions — a benchmark worth adding as a control (§12).
- **Hard to copy:** the dated, graded forward record (cannot be backfilled); the calibration data; the
  measured branch → industry effects; Roy's review record; the chain from macro to a monitored trade.
- **Keep secret:** prompts, mapping data, weights. **Show:** the reasons per name and the track record.
- This depends on discipline: no backfilling, and no unlogged prompt changes during a test.

## 11. Decisions (Roy, 2026-11-23)

1. Widen with a **sector layer** under the macro layer.
2. **Option B:** separate sector states; the macro state is not widened.
3. **Sectors** (GICS 11) for states; **industries** for questions and scores; split a busy industry out.
4. **One network** across layers; links in all three directions.
5. Sector news affects macro through **links and promotion**, not through the macro description. *(Replaced
   2026-11-25, `situation-network-trees.md`: read separately, ask together. The macro DESCRIPTION still does not read the
   sectors, but the stories are written from the joined state; promotion goes.)*
6. The company layer is the company stage, built for flagged industries only.

## 12. Open questions

1. **When:** now, with per-layer grading from day one, or after a few weeks of macro-only results?
2. **Caps:** 2 or 3 open questions per sector; 30 in all?
3. **News per sector:** the GNews topics and Federal Register terms for each of the 11 sectors.
4. **Promotion threshold:** how many industries, or how large a move on the market question?
5. **Split threshold:** when does an industry get its own state?
6. **Flagging for the company layer:** which chance or crossing, and how many industries at most?
7. **Prediction markets as a control:** compare our macro probabilities with Kalshi / Polymarket where the
   question matches?
8. **A "sector signals" line in the macro state:** later, once the macro baseline has a few weeks behind it?
9. **New themes from companies (§8.1; see §8.3):** theme promotion (how many companies make a theme), the wider way in (a
   scan of company news and calls), a theme's own level below industries. Not before the company stage returns.
10. **Flagged from below (§8.2):** the signals and their "far from usual" lines, how many industries at once, company
   flags linking straight to macro questions. Not before the company stage returns.

## 13. Build plan (Roy, 2026-11-23: "let's go for it")

The macro layer's forward test began the same day, so it may change (Roy: "nothing to damage"). *(Corrected
2026-11-26: the forward test has NOT started; it starts on `SITUATION_TEST_START`, `situation-network-horizons.md` §5.)* The §12 answers
below are Claude's DEFAULTS, built as constants Roy can overturn:

| §12 | Default |
|---|---|
| 1 When | now; per-layer grading from day one |
| 2 Caps | 3 open per sector, 30 across all sectors; macro stays 20 |
| 3 News | two GNews topics and two Federal Register terms per sector (`sectors.js`); FMP news on each sector's 8 largest names (`gics_companies` by market cap) |
| 4 Promotion | a sector question whose branches move industries in 3 or more sectors moves to the macro layer (gone with the trees, 2026-11-25) |
| 5 Split | not automatic yet: a split is a new entry in `sectors.js` (an industry code instead of a sector) |
| 6 Company layer | not in this build |
| 7 Prediction markets | not in this build |
| 8 Sector signals in the macro state | no |

Steps:

1. **Sectors** — `services/situation/sectors.js`: the 11 sectors (code, name, GNews topics, Federal Register
   terms), `sectorOf(code)`, the largest names per sector. `SITUATION_SECTORS` (on by default with the network).
2. **Records** — a node's `layer` (`macro` or a sector code); `layer` on dropped items and forecasts; an
   industry's macro-only chances; the sector state record; run kind `sectors`.
3. **Store** — `situation_sector_states` (one per run and sector), saved and read with the run.
4. **News** — Echo's `policy` reader takes its terms as an option (Echo's own five stay its default);
   `fetchSectorNews(sector)`.
5. **Sector state** — `sectorState.js` + `prompts/situation_sector_state.md`: the macro summary (code), the
   sector's prices (code), its news, policy, calendar and 1–6 candidate questions (the model).
6. **Sector network** — `buildNetwork` per sector with the sector cap and layer; cross-layer links by
   `linksFor` over every live node; caps per layer; promotion.
7. **Build** — the full build makes both layers; a head with no sector layer gets one added (`sectors` run).
   Mapping per layer; industries scored over all branches AND over macro branches alone.
8. **Update** — the macro update as before plus one call per sector with news; triage names the layers an
   article touches; an event update runs only those.
9. **Scorecard** — Brier per layer; industry long − short for macro + sector and macro alone.
10. **Board** — a layer filter on the network and questions; the sector states; dropped and caps per layer;
    the scorecard per layer. Axl's tool says the layer.
11. Tests, docs, a live build on dev, a browser drive, then commit.

### 13.1 The first live run (dev, 2026-11-23)

- $4.53: the sector states and networks $3.73, the mapping $0.81. All 11 sectors built; 20 links cross layers.
- 85 industries scored (the macro layer alone: 54). Biotechnology: wins 36%, loses 21%; the macro layer alone: no view.
- 5 sector questions were promoted to the macro layer (3+ sectors reached), e.g. Alphabet and Meta capex, AI data-center
  spending cuts, US gas storage, existing-home sales. Roy, 2026-11-23: keep 3 for now and watch the promotions for a few weeks; if small stories crowd the macro layer, raise
  it to 4 or also require a link to the market question.
- Some sector questions were single-company events (the Super Bowl audience, Netflix guidance): the sector prompt now
  asks for the INDUSTRY's question.
- GNews refused 5 of the 22 topics (too many requests a second, three sectors at once): the provider now spaces every
  GNews call, process-wide. Since 2026-11-25 one request at a time, its retries included, 1.3 s from one's END to the next:
  spaced from the first try, the next caller came in right behind a retry and got a 429 too.
- A near-empty sector answer (no question, under 2 news items, 10+ articles; 6 of 55 by 2026-11-25) is asked again once,
  then said as a gap; `stats.sectors.counts` keeps what each call returned and what was kept (`sectorState.isThin`).
- `news.isNoise` drops, by title, Congress members' stock trades, dividend lists and law firms' shareholder notices.
- The weekly budget ($10) counts scheduled runs: the week a network is built and then layered spends about $7 of it, so
  event updates may wait for the next week.

### 13.2 The weekly rewrite and the origin (Roy, 2026-11-23: "a real fix, not a plaster")

- **The gap.** A description was written in full only at the build and the monthly rebuild. In between, the weekly
  update refreshed the code's numbers only, and an event update changed nothing. So the network moved every week and its
  description did not: a question added by an update, or promoted from a sector, had no story behind it in the
  picture. (A one-time copy of a promoted question's evidence was considered and rejected: it fixed one way in and left
  the others open.)
- **The fix.** Every WEEKLY update rewrites the descriptions: the macro one (`state.rewriteState`) from the week's
  macro news and the live macro questions with their reasoning, promoted ones included; then each sector's
  (`sectorState.rewriteSectorState`) under the new macro backdrop, from its news and its live questions. A failed
  rewrite keeps the old readings with fresh numbers, and says so in the run's gaps. About $1 a week more.
- **Why it matters although the updates do not read the description:** the sector backdrops are cut from it, the
  plain-LLM control is asked from it, and the board is how Roy sees the way the network thinks.
- **The origin.** A promoted question lives and updates in the macro layer but keeps `origin` (its sector): forecasts
  are graded by origin and "macro alone" counts only questions born macro. The board marks it "from <sector>".
