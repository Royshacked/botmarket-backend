# Questions to the forecast — a builder mode (design, 2026-11-29)

**Status: APPROVED 2026-11-29 (§6 answered: 1 b · 2 same · 3 yes · 4 ok) — building in §7's order.**
**2026-12-06 (axl-analysis-offer.md, not built yet): the mode becomes ADMIN ONLY; users get a company or theme analysed
through Axl's offer, with no cap — decisions 2 and 3 below are superseded there.**

Roy, 2026-11-29: "Situations asks questions in his run and in the different layers. What if a user has a question?" →
"maybe it should be a mode … a builder mode like atlas and mentor and analyst". His calls:

1. **Shared.** A valid question can affect the rest of the network, so it is the house's, not the user's.
2. **Every user** has the mode.
3. **Cap: one question a week** per user; Roy and Marce no limit.
4. **Prod writes to dev's network** for this (prod reads dev's network today: forecast-view.md §8b).
5. **Company questions too** — "is QUBT good for investment": the network reads the company's state, its industry's and
   themes', and asks questions of its own where it has none.

## 1. What the user does

The mode picker gets a fifth entry, **Forecast** ("Ask the forecast"). One card up front, like the analyst's:

- **"What do you want to know?"** — free text. Two kinds, told apart by the card's check (§2):
  - an **event** — "Will the Fed cut in March?", "Does OPEC+ cut output in 2027?", "What happens to airlines if Iran
    closes Hormuz?";
  - a **company** — "Is QUBT good for investment?", "What could move NVDA this year?".
- **"By when?"** — optional (a date or "in 6 months"); the build sets one when the user gives none.

The card checks before anything is built (§2), so the answer may come at once. Otherwise the build runs on its own lane
(desks/builds.js) and ends with a **summary to confirm** — the question, its answers with odds, who each moves, what to
watch, when it is decided. **Confirm puts it in the house's network** (a new run, §4); Dismiss drops it and nothing is
saved. The user is told when it is decided and how it came out (the grade).

In chat, Axl answers a question the network already tracks (get_forecast, the company view) and offers the mode for one
it does not — the way he offers the other builders.

## 2. The check — does the house already track it?

At the card's answer, before the build (the analyst's "already covered" check is the pattern, asking.js):

1. **Code** gathers the candidates: every LIVE question in the latest run (all layers) and in the open company parts
   (`situation_company_nodes`), ranked by word overlap with the user's question and the names in it (grow.js's
   `sameWords` idea; companies by symbol / name).
2. **One small model call** (Sonnet, low) reads the user's question against the top ~15 and answers:
   - `same` — the house asks it: **the answer is given now** (odds, why, who it moves, from the run); nothing is built,
     the week's question is not spent.
   - `close` — the house asks a near one (another date or threshold): the near one's answer, what differs, and the
     choice **"build mine anyway"** (that spends the week's question).
   - `new` — on to the build.
   - `not_a_question` — opinion or advice ("should I buy?"): said plainly; a company is handed to §3's company read.
   - `group` (Roy, 2026-11-30) — how an INDUSTRY, a SECTOR, a THEME or a GROUP of companies will do, or whether it is
     interesting ("will nuclear power companies be interesting over time?", "does an industry beat the market"): that is
     what the network forecasts, so it is ANSWERED, never built, the week's question kept. The judge is given every row
     the house scores and names the one that IS the group (`group_code`, only a code the house scores) and up to 4 nearest
     (`related`). The answer (`forecast.tools.houseGroupRead`) starts IN SHORT, in plain words (favourable / unfavourable
     when called, leaning, or no clear view; a large move when its chance is 25%+), then IN DETAIL: near and far, the
     chance of a large move, the crisis / upside / move flags' written lines — no questions. A group the house does NOT
     track is ADDED as a theme first (`themes.addUserTheme`, layers §8.4 "From a user's question"): live and scored at
     once when it passes the checks, and the header says so ("added as a theme the house now tracks, and read just now").
     Axl's `ask_forecast` starts the same in the background and says to ask again in a few minutes.
   - `refused` — nothing that could ever be decided, and no group or company to read. (Until 2026-11-30 "does an industry
     beat the market" was refused here; the dev Forecast mode refused "will nuclear power companies be interesting".)
3. A **company** question with no live question about the company goes to §3 — it is a company build, not an event one.

## 3. A company question — the company layer on demand

The company layer already opens ONE-COMPANY parts (`co:SYM`, companyParts.js) on a big event or a triage pass. The mode
opens one ON DEMAND:

- **Already a part** → its call (near / far), the branches behind it in plain words, its own questions' odds and dates,
  and what would change it — at once, nothing built (the analyst's coverage is offered beside it when the name has none).
- **No part** → the build opens one: a synthetic `co` part (`event.why` = the user's question; its basket's paths from
  the head), `buildPart` as the weekly does it (the shortlist, the reading call, 2–4 questions, odds, mapping, links),
  then what `runParts` does after it — the record into `situation_company_parts`, its nodes into
  `situation_company_nodes`, the scores (`scoreParts`) — and `readHead({ fresh: true })` so every read sees it.
  **Limits:** the company layer looks only at liquid names (market cap ≥ $300M, $1M a day traded — companyLook.js);
  a name outside it is told so (no part), and the industry's and themes' calls are its answer. `CAPS.co` (5 open one-
  company parts) is the weekly's rule; the user's parts sit beside it (§6 question 2).
- **"Good for investment"** is also the analyst's question (coverage). The mode gives the NETWORK's read — event-driven,
  what could happen and what it does to the name — and never a rating or a target; the summary offers the analyst's
  coverage when the name has none (the split Axl's company view keeps today).

## 4. An event question — into the network

The build uses the network's own steps on ONE question (no new method, no new schema — the update's schema at the API's
grammar limit is not touched):

1. **Frame it** (Sonnet): the question as the network asks — 2–4 answers that cover what can happen, a decide-by date,
   how it settles, its layer (macro or a sector), the industries / themes it may move; checked by `shapeQuestion`.
2. **The news** on it (the network's web news, one search).
3. **Odds** — `giveOdds({ only })` with the network shown around it (the house's method: three runs that must agree).
4. **Into the network** — `toNodes` (it may hang under a live question), `linksFor` (its links to the rest),
   `mapTrees` (who each answer moves), `propagate` + `scoreIndustries` (the scores move with it).
5. **The summary** (§1). **Confirm saves a new run** from the latest one (`saveRun`, `kind: 'question'`,
   `parent_run_id`, the asker kept on the node as `asked_by`): the network's own optimistic rule holds — if the head
   moved while it built (a weekly ran), it is rebuilt on the new head once, else the user is told to try again.

The weekly update then treats it like any question: moved by news, resolved on its date, graded.

## 5. The cap, the cost, prod

- **One question a week per user** (a built one — §2's `same` / `close` / refused answers are free). Roy and Marce: no
  limit — the allow-list that already names them (`SITUATION_USERS`). Kept per user in `forecast_questions` (who, when,
  what, the outcome, the node / part it became).
- **Cost** (to measure on dev): the check ~$0.01; an event question ~$1–3 on the house's Opus odds (three runs over the
  network's text), less on Sonnet; a company part ~$0.60–1.00 (the layers doc). Booked on the house ledger and counted in
  the network's weekly ceiling; a build that would pass it waits for the next week, and says so.
- **Prod writes to dev** for this mode only: `situationDb({ write: true })` opens the source database writable for the
  mode's path; every other network write on prod stays refused (sourceDb.js). The build runs ON PROD (the laptop is not
  always on). The price: prod runs the network's build code, so a code skew between the two matters more — push both
  together. The per-user record (`forecast_questions`) is on the asker's own database.

## 6. Decided (Roy, 2026-11-29: "1.b 2. Same 3.yes 4.ok")

1. **The caps.** The network keeps at most 30 open macro questions (and per-sector, long-question caps). A user's
   question: (a) counts like any — the lowest-ranked question goes to the dropped list, maybe the user's own next week;
   (b) its own places beside the caps (say 10, oldest out first); or (c) never dropped until it is decided.
   **DECIDED: (b)** — `USER_CAP` places beside the caps, the oldest out first.
2. **Company parts** the same: beside `CAPS.co`, with the weekly's rule to close a part that goes quiet. **DECIDED: same.**
3. **Review.** Every user question in the network goes on Roy's review card (`situation_review`) when it lands, so a bad
   one can be dropped. **DECIDED: yes.**
4. **Names.** The mode's label ("Forecast" / "Ask the forecast") and whether users see "the house now tracks your
   question" in the Forecast view (an "Asked by users" strip on The view). **DECIDED: ok** — "Forecast", and the strip.

## 7. Build order (once approved)

1. The check (§2): candidates + the judge, as a service with tests; Axl answers from it in chat. **BUILT 2026-11-29**
   (situation/questionCheck.js, Axl's ask_forecast; 8 live questions $0.06).
2. The mode's shell: registry / modes / builds / questions / the card, the cap and `forecast_questions`; FE picker,
   card, summary. **BUILT 2026-11-29** (desks/forecast.desk.js — a builder whose turn is code; asking.answerForecast: what
   the house tracks goes to an Axl turn on the user's question, a new one is a build; forecastQuestions.service).
3. The company build (§3). **BUILT 2026-11-29** (userQuestion buildCompany / saveCompany on companyParts.buildPart; a user's
   part keeps its own place beside CAPS.co — chooseParts skips it — USER_CAP of them, the oldest closed). Dev preview RKLB:
   ~$0.05–0.07 on the test model, ~3 minutes (the profile reads); the odds answer came back naming no asked question in 2 of 4
   runs — ONE RETRY added; the root cause (the company layer's odds numbering) is the weekly's too, open.
4. The event build (§4) and the save as a new run; prod's narrow write. **BUILT 2026-11-29**, prod's write too
   (sourceDb.situationWriteDb, the saves only)
   (situation/userQuestion.js; the users' places: layers.USER_CAP / userOut, skipped by holdCaps and treeBuild.limitOut).
   **The status quo moves nothing** (dev preview, 2026-11-29: "no recession" at 85% mapped UP took Regional Banks' far call
   0% → 85% on one question; Roy chose (a)): the framer names the answer that means nothing changes, and its effects are
   cleared. Dev preview after it: $0.19 on the test model, the recession branch (17%) moves the exposed names ~15 points.
5. Drive it on dev (an event question, a company question, a duplicate, the cap), measure the cost, then prod.

**The Confirm's time (Roy, 2026-12-03: QUBT's Confirm "failed because of exceeded timeout" — it HAD saved; the screen's
30 s gave up first).** From the laptop to dev's database the Confirm read the company look WHOLE (2,788 documents, 12 MB:
140 s), a whole run (12 s) and then waited for the head view's fresh read (13 s). Now: the look is read for the names it
needs only (the company and its basket at the build, the picked ones at a re-score); runs are read KEPT
(store.readRunKept); a company Confirm on the head it was built on saves the build's rows (no run read, no re-score); the
head view's fresh read is started, never waited for. And every desk commit (`act`) waits 180 s on the client (COMMIT_MS,
session.service.remote.js): a commit is a write, and a 30 s cut-off reports a save that lands as a failure.
