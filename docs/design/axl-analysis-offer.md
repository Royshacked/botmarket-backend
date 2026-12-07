# Our analysis department — Axl offers the analysis (design, 2026-12-06)

**Status: AGREED with Roy 2026-12-06 (§2); BUILT 2026-12-07 (§6) — not pushed, not driven yet.**

Roy, 2026-12-06: a user asks Axl "how is CVX?" or "how is CVX for trading?" — Axl cannot tell whether they want to know
about the company or want it analysed for trading. And no user should learn how the house works. So: Axl answers about
the company from his own knowledge and browsing; if the house has it, he adds what "our analysis department" says; if it
does not, he ends with an offer — "do you want our analysis department to analyse it for you?" — and a yes starts the
analysis: pulsing under the prompt box, one summary when it is done. The same for a theme the user asks about ("cyber
security").

## 1. Today (what this changes)

- `get_company_view` gives Axl the house's forecast on the name, Prometheus's trade and the measured profile
  (prompts/axl_system_prompt.md "A company — the house's work, and yours").
- A name with no house view: Axl tells the user to switch to the **Forecast mode** (the picker) and ask again
  (forecast-questions.md). Every user has the mode; one question a week per user.
- The Forecast mode builds an EVENT question or a COMPANY (a one-company part, then Prometheus's run on it). It cannot
  make a THEME — themes go live only through the network's own process (auto-live themes, e.g. Robotics, Nuclear power).
- User-facing words name the machinery: "the house analyst", "the house's forecast", "our technical profile"; tool
  outputs say "network", "question".

## 2. Roy's decisions (2026-12-06)

1. **No cap** on a user's analyses for now (the one-a-week cap does not apply to this path).
2. **ONE summary, when it is done** — no "started" message and later card; the pulse under the prompt box until then.
3. **Themes go live right away** — no review card first.
4. **The Forecast mode is ADMIN ONLY.** Events ("will the Fed cut?", "what if Hormuz closes?") are the admin's, through
   the mode. A user's event question gets Axl's view only: the house's odds if it is tracked (`ask_forecast`, as
   today), else Axl's own reading from his knowledge and the web, said as his — no offer, nothing built.
5. **The phrasing: ANALYSIS, not forecast.** Everything a user reads says "our analysis department" / "our analysis" —
   never forecast, network, question, odds machinery, Prometheus or Proteus by name. It may say what the department
   sees ("our analysts see two ways up…", a rating, a target, why); never how it is made.

## 3. The flow (a user)

1. **Axl answers every company or theme question himself** — his knowledge, the news, the web — and, when the house has
   it, what our analysis department says (the trade: rating, target, why, what breaks it; the ways up and down).
   "How is CVX" and "how is CVX for trading" get the same answer. **NO OFFER TO TRADE** (Roy, 2026-12-07 — whatever the
   rating; Mentor is reached when the user asks for a trade, never offered here):
   - COVERED → our analysis department's view AND Axl's own (his knowledge and the web), side by side, each said as whose
     it is; that's the answer;
   - NOT covered (a company with no trade, a theme that is not live) → the offer, with a SHORT word on what coverage means:
     the department analyses it now AND keeps following it from then on, its view kept up to date as things change, the
     first read brought here when it is ready. E.g. "Our analysis department doesn't cover CVX yet. Want them to start?
     They'll analyse it now and keep following it — their view updates as news comes in. I'll bring you their first read
     when it's ready."
   - NEVER HOW (Roy, 2026-12-07): no word of questions, odds, scenarios, a network, forecasting machinery or the agents
     by name — in the answer, the offer, the pulse, the summary. What the department SEES (a rating, a target, why, the
     ways up and down, what would change its mind) may be said; how it gets there may not.
2. **A yes starts the analysis in place** — no mode switch, no retyping, no Confirm: the yes IS the confirm. Axl starts
   the same build the Forecast mode runs, on its own lane (desks/builds.js), pulsing under the prompt box.
   - a company → its part opened (userQuestion's company path), then Prometheus's run on the name;
   - a theme → the theme made, its members, made live and scored (NEW: §4 3).
3. **One summary when it is done**, as Axl's message: for a company, Prometheus's TRADE in plain words (rating, target,
   why) — so the build waits for his run, not only the part; for a theme, its outlook near and far and its leading
   names. Saved without a Confirm.
4. Afterwards the name / theme is covered for everyone (shared, as every analysis is).

## 4. What to build

1. **The mode admin-only** — the picker (frontend `cmps/ChatTimeline/mode.utils.js`) and the backend gate
   (`services/desks/modes.js`); `ask_forecast` unchanged for users (tracked → the house's odds; else Axl's reading).
2. **Axl's offer → the build.** A tool (or route) Axl calls on the user's yes that starts the forecast desk's build
   for a company or a theme without the mode; the build saves on its own at the end (no Confirm for this path); no
   weekly cap on it.
3. **A theme build** — a user's theme made, its members picked, live at once, scored in the next pass (or a run of its
   own), Prometheus queued on its names the usual way.
4. **The summary waits for the result** — a company's build ends when Prometheus's trade lands (his queue,
   prometheus/layer.js), and the summary is his trade.
5. **The wording** — Axl's prompt, `get_company_view` / `ask_forecast` outputs as Axl reads them, the build's summary,
   the cards, and the user-facing labels (the Forecast view's name and tabs included) → "analysis". Admin screens may
   keep the machinery's words.
6. **Tests and a browser drive** of the whole flow on paper: a covered name, an uncovered one (yes → pulse → summary),
   a theme, an event question as a user (no offer) and as the admin (the mode).

## 6. Built (2026-12-07)

- **The mode admin-only** — `modes.ADMIN_MODES` (setMode refuses a trader: `forbidden`); the picker shows it to the admin
  only (frontend `mode.utils.modeOptionsFor`). The forecast desk itself stays open (canSpeak), so nothing else changed.
- **The offer and the yes** — Axl's `start_analysis` tool (tools/analysis.tools.js; not offered without a session) →
  `analysis.service.startAnalysis`. DEPARTURE from §3 2 (raised): not the builds lane — its own background run, because
  the build path is the mode's (admin-only now) and waits on a Confirm; the pulse is the session's waiting line
  (`waiting.analysis`, drawn under the prompt box by the existing `behindLines`; no build holds on it — builds.stillWorking).
  A company is Prometheus's run (askCompany — as the mode's own company path does; no part is opened first, as §3 2 said); a
  theme is `themes.addUserTheme` with `capped: false, force: true` (no daily cap; a theme waiting for Roy goes live too).
- **One summary** — written by the network's model from the result in plain words; code checks it (plainWords.howWord)
  and asks once more on a slip, then writes its own from the ratings alone. Posted as Axl's message; the pulse comes down.
- **Never how** — services/plainWords.js (one place): a user's `get_company_view` reads the department's view with chances
  in words, handles cut, the machinery's nouns turned (`formatCompanyViewForUser`; the admin keeps `formatCompanyView`).
  `ask_forecast` on a group the house does not follow OFFERS it (it no longer adds the theme in the background). Axl's
  prompt: the NEVER HOW section, both views when covered, no offer to trade, the offer when not.
- **Labels** — the Forecast view is "Analysis" (the Floor list, the panel, its back button, Info); the book's origin chip.
- **Bug-hunt fixes (Roy: "fix bugs", 2026-12-07)**: a restart RUNS a cut-off analysis again (its line carries the subject
  and question; `analysis.sweep` at boot); a summary whose chat was filed meanwhile lands in the user's chat now; no cap
  for real — `askCompany(…, { ceiling: false })` (the spend still counts toward the day); a trader's `get_forecast` /
  `ask_forecast` reads come through `plainWords.plainForecast` (chances in words, by code — the admin's as they are); the
  word check no longer trips on "a telecom network" or "bank branches"; Axl's background theme path
  (`houseGroupRead` 'background', `themes.planUserTheme`) deleted — the offer replaced it. A cleared waiting line now
  reaches a filed session too (session.setWaiting).
- **Not yet**: the browser drive (§4 6).

## 5. Open (not decided)

- ~~What the Forecast view is called for users~~ — DECIDED 2026-12-07: **"Analysis"** for users, its tabs named to match;
  the offer's wording as in §3 1 (Roy: "It's ok").
- Cost: watched on the first weeks; a cap may come back with the paid tiers (project_payments).
- forecast-questions.md decision 2 ("every user has the mode") and 3 (the weekly cap) are superseded by §2 here.
