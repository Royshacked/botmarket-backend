# The Forecast view: the network takes over from Pythia, Argus goes (Roy, 2026-11-28; PLAN, not built — ▶ Roy's)

The situation network (situation-network-layers.md) now calls the market, industries, themes and companies, and is
graded. This plan makes it the house's one forecast: every user sees it read-only, Pythia goes to sleep, Argus is
deleted, and his jobs move to Mentor. Atlas is rebuilt separately (Roy, 2026-11-28) and is out of scope here.

## 1. Decisions (Roy, 2026-11-28)

1. **The Forecast view.** One menu item for EVERY user, the admin included, READ-ONLY. It replaces today's Forecasts
   item and Pythia's heat map.
2. **The network replaces Pythia.** Pythia goes to SLEEP: her weekly run stops, her desk is not routed, her code and
   data stay (not deleted, unlike Kairos).
3. **Prometheus stays** and analyses the names the network sends (§4) and the names users ask about through Axl.
4. **Argus is DROPPED ENTIRELY.** His jobs, one by one:

   | Job | Replaced by |
   |---|---|
   | A. The chain (Pythia's verdict → Argus's best 5 → Prometheus) | The network sends its names to Prometheus (§4) |
   | B. Book timing (now / wait on the lists' Buys) | **Mentor's background read** on the lists, combining Prometheus's coverage, Proteus's profile and the network's read; graded |
   | C. Picking a name for Mentor when the user has none | **Mentor**, from the house lists, the same gate (only names on today's lists) |
   | D. The "find one for me" card (up to 3 names) | **Mentor** |
   | E. The house label | **The network's view**, read by Mentor (§5) |
   | F. Leftovers (old Hotlist summary, replay lab, drives, the desk) | Deleted (§7) |

5. **Who sees what.** The network itself runs admin-only. Today's Situation board stays Roy's and Marce's
   (`SITUATION_USERS`). The Forecast view is everyone's. Users talk to Axl about it.
6. **Horizons.** SWING = the network's NEAR window (0–6 months; graded at 3 and 6 months). LONG TERM = FAR (6–24 months).

## 2. The Forecast view

Read-only. One read from the latest run; nothing on it triggers a model.

1. **What's on the table.** A short description of the market (SPY / QQQ / IWM: pushed up / pushed down by the
   network's events, never a price forecast), the industries and the themes: the live questions that matter most, and
   what can happen (the main branches, with the scenario reads already cached, scenario.js).
   Written by the model once a week after the run (one Sonnet call, cached, the same for every user; ~$0.05), with
   the flags (flags.js) under it (Roy, 2026-11-28: OK).
2. **The industry heat map.** Every industry the network scores, coloured by its call (win − lose), a Near / Far switch,
   Near first. Themes beside it as their own row. Each sector LEADS with a tile "<sector> as a whole" (its ETF row,
   situation-network-coverage §5; 2026-11-30), opened like an industry (its drivers, the sector's companies).

   **The view, 2026-11-30 (Roy: "where can I see about a crisis coming, something heating up, the big indices?"):**
   "Moving this week" puts CRISIS POSSIBLE, UPSIDE BUILDING and HEATING UP first, coloured; "The market" is a card per
   index — next 6 months and 6–24 months, up / down and the chance of a LARGE fall or rise (its `tail`), a crisis /
   upside badge and the flag's written line (the drivers in words, never the questions); "Sectors as a whole" below it,
   the same card per sector, the flagged ones first, each opening its page.
3. **Click an industry:** its description (what pushes it: the questions and branches behind its score, its flags) and
   its companies: those with a company call first, then the rest of its basket.
4. **Click a company:** its story. The network's call on it if it is in a company part (and why), the questions that
   push it, Prometheus's coverage if there is any, and Proteus's bottom lines.

   **§2b The company's story, BUILT 2026-12-03** (Roy: "When I click qubt row … I see the forecast win and lose rates — but
   no story … what can develop for the good and what can develop for the bad"). Until then the page showed the odds only:
   the read took ONE part's scored row (for QUBT the theme's, one path, no reason) and looked the reasons up in the main run,
   where a company question never is. Now `companyStory` returns `story` (services/situation/companyStory.js):
   - **What could lift it / What could sink it** (`companyPaths`, code, free on every read): every live question of every
     running part that picked the company, and every main branch mapped onto it (`part.network`) — each answer that moves
     it, with its chance (through the branch it hangs under), the size and when (near / far), the date it is decided, WHY
     (the mapping's line) and what to watch (its signpost); the likeliest × largest first, 8 a side.
   - **The open questions** whole, with every answer's chance.
   - **The written story** — Roy's choice (1): 3–5 sentences a company (what it is here, the case for, the case against,
     what decides it first), ONE Sonnet call a part (prompts/situation_company_story.md; `writeStories`), written in the
     company tick every week for every open part and at a user's company build; stored on the part (`stories`), read free.
     Only what the paths say: no new facts, no prices, no advice. QUBT's two parts on dev, 2026-12-03: $0.04.
   Shown only on the company's own page (a row's click), never in the lists. A company no part reads keeps the page as it
   was (its industry's call).
5. **The Swing list and the Long term list** (§3).

## 3. The lists

Today's Swing / Long term (houseBook) are Prometheus's coverage of the names the chain sent, while Pythia still calls
their industry (`stillCalled`). They stay Prometheus's coverage, split by the target's horizon (3m / 6m swing,
12m+ long term), but the source and the "still called" test move to the network:

- **Sent by:** the network (§4), read back from the research_queue row as today.
- **Still called:** the network still calls the name's company (if it has a call) or its industry or theme to win on
  the list's window (near for swing, far for long term). It drops off the list when the network stops calling it.
- **Graded** as today (the move against SPY since the target was set, hit / broken / expired), plus the network's own
  company grades.

## 4. What the network sends to Prometheus (Roy, 2026-11-28: OK)

After each weekly run, to the research queue (house-owned, the same run, the same coverage):

1. **Every company with a call in a company part** (near).
2. **The names for the lists:** an industry or theme the network calls to win, with no company part, has no names
   picked by anyone now that Argus is gone. They come in the code's candidate order (houseScan.candidates: a liquidity
   floor, the industry's named companies first), up to a few per industry, inside the weekly cap (Roy, 2026-11-28: OK).

About 10–20 names a week. A name already covered is re-read only when its call changed (as the coverage monitor does).
User-asked names reach Prometheus through Axl, as today.

## 5. One shared read: "how the house sees this name"

Today every reader asks Pythia (industryAssessment.listForBook, industryView.viewsForSymbols, pythiaStance). One new
service answers instead from the network's latest run, for a symbol or an industry: its company call (if any), its
industry's and themes' calls, near and far, with the odds and the main reason. ONE mechanism, many readers
(CLAUDE.md: share the pipe):

| Reader | Today (Pythia) | After |
|---|---|---|
| Mentor's starting point (houseLabel) | "on the house's swing list" | "the network calls its industry to win, 68% (near)", or the company's own call |
| Prometheus (industryCase tool, pythiaStance on calls) | her assessment of the name's industry | the network's read of the name and its industry; his calls freeze the network's stance instead |
| Axl (get_company_view, industry tools) | her verdicts | the network's read (Axl already has the situation tools) |
| The lists (houseBook `stillCalled`) | her verdict | §3 |
| The Forecast view | her map | §2 |
| Atlas (houseIndustries, industryLimits, sleeveSource) | her verdicts, hype brake, avoid | **Switched OFF** (Roy, 2026-11-28); Atlas is rebuilt separately. The house-industries tool returns none; the hype brake and the Avoid flag no longer apply; sleeve sourcing screens without her long-term industries and named companies. The INDUSTRY CAP (a third of the book per sub-industry) stays: it is classification, not her verdict. |

## 6. Mentor's new work

1. **Picking (C, D):** Mentor gets the house-list tool (horizonList.tools.js) and the gate Argus had: he only picks
   names on today's lists. His hand-off to Argus goes; the "find one for me" card is filled by him; his prompt gains a
   short picking section.
2. **The background read (B):** replaces bookTiming. Weekly, on each Buy on the lists: now or wait (a price, or an event
   with its date) and what would make that wrong, reading Prometheus's coverage, Proteus's profile and the network's
   read. The same row for every user, house ledger, batched as bookTiming is. **Graded:** did "now" beat "wait"?
3. **The house label (E):** his opening reads §5.

## 7. Deleted

- **Argus, the desk:** prompt, tools, routes, his entry in the desk registry and Axl's specialists, the scanner agent,
  houseScan.argus, hotlist.argus, argusReplay, bookTiming (moved to Mentor), his drives, the CLAUDE.md line. His dev
  data dropped (prod later). The old admin-only Argus summary on past Hotlist boards goes; the boards keep their names.
- **Pythia, asleep:** PYTHIA_WEEKLY off, the house scan off, her desk not routed, her map and Forecasts item gone from
  the menu. Code and data kept.
- `HouseChip` (orphaned) goes.

## 8. Build order

1. The shared read (§5) and its tests. **BUILT 2026-11-28** (services/situation/networkView.js).
2. The network's feed to Prometheus (§4) and the lists' "still called" (§3). **BUILT 2026-11-28**
   (services/situation/feed.js, companyWatch's 'feed' step after the parts and the daily pick-up; houseBook
   `networkStill`; researchRun `networkOpening`). Notes: the long side only (a call to lose sends nothing, as an Avoid
   did); still called = what the network calls the NAME now (its own call, else its industry, else a theme), so a
   company that left its part stays while its industry is called; the feed runs with the company layer
   (SITUATION_COMPANY). The dev dry run (2026-11-27 run): 10 companies + 3 each from 5 baskets, the 25 cap reached.
3. Mentor: picking (C, D), the label (E), the background read (B) with its grades.
   **3a BUILT 2026-11-28** (C, D, E): services/mentorPicks.service.js behind the "Find one for me" card; Mentor's chat
   reads `get_horizon_list` himself instead of routing to the stock picker; the handed-over name's label is
   networkView.viewLine. The pick call runs on the house chat model (on dev an OpenRouter model whose key was out of
   credits on 2026-11-28; the live check ran on Sonnet 5.5).
   **3b BUILT 2026-11-28** (B; Roy: "networks odds for industry and company and prometheus read — they decide if now or
   wait", "i want proteus chart insight as well"): bookTiming.service is the trader's. Code gates on the network (the
   company's own call, else its nearest scored basket; themes not read) on the book's window — lose → `against`, no call
   → `wait_odds` (the odds now against 60%); called to win → Mentor reads the analyst's thesis, the network's line,
   Proteus's read on the book's scale and the chart → `now`, or `wait` for a PRICE. Graded in `book_timing_history`:
   now / against at 28 days against SPY; wait right when the price was touched within 28 days, else only if buying lost
   to SPY; wait_odds at the week the call comes (price lower than at the read) or when the name leaves the lists; a name
   counted once per 28 days. Dev dry run: 14 read, 13 by the gate (11 wait_odds, 2 against), 1 by the trader.
4. The Forecast view (§2): backend route, then the page; drive it. **BUILT 2026-11-28** (services/situation/forecast.js,
   api/forecast; FE ForecastViewPanel under the old map's key and panel, labelled "Forecast view"). The map's colour is
   win − lose over the OPEN questions (the call's own rule) — whole-score colour painted Machinery 100% from an answered
   event. Pythia's board is not reached from the view (no Board button) ahead of her sleep. Dev note: $0.036.
   **The note as STORYLINES, 2026-11-29** (Roy: "more like stories"; two samples read, then "let's build it"): Opus
   (NOTE_MODEL, kept on Opus whatever SITUATION_MODEL says) writes a headline, 3–5 storylines (story · how it could go ·
   watch · the industries it touches, linked · the companies in it) and COMPANIES IN FOCUS, from the network's readings
   of the world, its furthest-reaching open questions, the calls, the flags and the company layer, where each called
   company carries the branches AHEAD behind its call. Roy: explain a call by what will happen, not by what was, so a
   company's line in the material is what the business is, never its last print. shapeNote keeps only scored industries
   and company-layer symbols. Older four-part notes still render. Dev: $0.12–0.29 a note.
5. Pythia to sleep; Argus deleted; docs (CLAUDE.md, CODE_MAP, README, the desk docs). **BUILT 2026-11-28**: 5a-1 get_forecast
   for Axl (every user) and Prometheus, Atlas's Pythia tools off; 5a-2 her loops off, her desk unroutable (`asleep`), her
   board hidden; 5a-3 Atlas's limits classification-only (the cap stands), the lists by the network (option A — on dev
   Swing 19 stayed / 143 left, Long term 0 / 73: the network makes few far calls), calls freeze the forecast's stance;
   5b Argus deleted (agent, desk, prompt, Hotlist and house-scan files, replay lab, label, tests, scripts; frontend
   surface, badge, chip, his Hotlist read and record), `scanner` a retired bot on both sides, the sleeve's line said by
   the portfolio manager, the research queue's sleeve source `sleeve`. NOT DONE: prod (data drops, push). **With the sleep (Roy, 2026-11-28,
   option A):** Pythia's chain names come OFF the Swing / Long term lists unless the network calls them too (houseBook:
   a `pythia` origin's "still called" becomes networkStill) — they stay in Covered companies, coverage live; the lists
   become the network's. (On dev all 63 list names were Pythia's chain names on 2026-11-28; the network's feed had not
   run yet.) Also before Argus's files go: bookTiming's `techLine` moves out of hotlist.argus.js.

Each step: tests, bug hunt, conflict check, Roy's OK before fixes. Nothing on prod.

## 8b. Prod reads dev's network (Roy, 2026-11-29: "enough to run it in dev and prod will get the data from dev")

While the network is developed it runs on dev ONLY. Prod sets `SITUATION_SOURCE_DB=axl_dev` and becomes a READER
(services/situation/sourceDb.js): every `situation_*` collection opens on axl_dev, same cluster, READ-ONLY (a write
throws); everything else (coverage, lists, research queue, users, gics_companies) stays on prod's own database. A reader
never runs the network or its company layer, whatever SITUATION_NETWORK says. It runs the FEED itself
(companyWatch.readerFeedTick): once dev's company slot says its week is fed, prod runs the same feed into its OWN research
queue (its record: `network_feed` on prod), plus the daily pick-up, so Prometheus covers the names on prod.
Accepted: the network moves only when the laptop runs dev's week; what is tried on dev shows on prod; a change to the
network's stored shape needs prod redeployed with it. Live-checked 2026-11-29 as a reader on an empty own database.

## 8c. The Hotlist deleted (Roy, 2026-11-29: "all we need from there now is coverages, and event driven")

The Forecast view takes its two tabs: **Covered** (the whole house book, `GET /api/forecast/book`) and **Event driven**
(Echo's events, `GET /api/forecast/echo`, `/echo/:id`); a row or a linked company opens the company page. Gone, code and
data: This week (the run-up rule), the day boards, the checkpoint boards and outcome log, the screener's research chain,
Prometheus's catalyst / run-up read everywhere (his CATALYST mode, get_runup_history, Mentor's short term swing read —
a short swing now builds with no analyst read, like a day trade), the scorecard UI (Roy designs a new one; the coverage
calls' record stays), the row page with its measured profile and "Chat about it", Axl's get_hotlist and `<show>hotlist`.
Kept: the nightly stats pass and its monitor (the lists' prices, the timing read), and the screener LABS (research code:
their two shared helpers moved to labStats.util.js).
Data: `scripts/delete-hotlist.mjs` (dry run by default; backs up first) — dev applied 2026-11-29; prod after the deploy.

## 8d. Echo deleted — the Event driven tab gone (Roy, 2026-11-30: "we don't need echo and event driven")

The view keeps FIVE tabs: Heat map · The view · Swing · Long term · Covered. Gone, code and data: the Event driven tab
(`ForecastEcho`, `echo.utils`), `GET /api/forecast/echo` and `/echo/:id`, and everything behind them — Echo, the event
analyst (Axl's subagent), his pipeline and loops, Mentor's Echo hand-off, the events in Axl's company view
(docs/design/echo-pipeline.md, echo-desk.md: history). Kept for the network: the Federal Register / FMP news / defense
readers (`services/situation/intake.js`) and `sectorEtf` (`services/situation/market.js`, Prometheus's calls). Old chat
rows from Echo still render (the frontend keeps his name and glyph). Data: `scripts/delete-echo.mjs`.

## 8e. Industry photos and company logos (Roy, 2026-12-03; BUILT)

**Heat-map tiles:** a real photo per industry behind each tile — greyscale at 45% UNDER the tile's own heat colour (the
green / red stay exactly as they are), tiles 10% taller (58 → 64 px), the name and numbers brighter (white with a dark
shadow on black; black with a light halo on white). Chosen from a mock of Energy and IT on 2026-12-03 (Wikimedia
Commons photos). The photos are found and stored ONCE with the app (~160, licence + author kept), each one checked by
eye — the first search for "Oil & Gas Equipment & Services" returned the Deepwater Horizon fire.

**Company logos — BUILT 2026-12-03** (services/logo.service.js, `/api/logo/:symbol`; the page's CompanyLogo):
1. **FMP** `https://financialmodelingprep.com/image-stock/<TICKER>.png` — no key; 2,770 of the 2,788-company universe
   (99.4%; the top 100 by value all). Its stand-ins count as none: one shared flag image, and 16-pixel images under 400 bytes.
2. **Massive** ticker details → `branding.icon_url`, the key in a header — ~5 calls a minute shared with the candles, so
   only FMP's gaps (~29), one lookup at a time, at most one a minute; a gap met while that gate is shut is not remembered.
3. **Brandfetch — DROPPED** (Roy, the same day: FMP covers nearly all; it would need a registered client ID).
4. The ticker's first letter; FX pairs, futures and indexes never ask.
Kept in memory (found a week, none a day), browser-cached 30 days (a none an hour); nothing in the database. The page puts
a near-white mark on a dark tile and a mark under 4:1 against black (Intel, Bath & Body Works' navy) on a light tile, by
WCAG luminance, so every logo reads on every theme. Where (Roy): the company page's title, the Forecast view's lists, the
Menu's lists, and Axl's chat (the chart / ticket / setup / heat-map buttons and the ticker chips).

## 8f. The company page: one result (Roy, 2026-12-08; BUILT)

Roy on QUBT ("hard to understand if to buy or not and when"; "there should be one result that prometheus judge from its
company and the network's verdict"). The page, top to bottom:
1. **The bottom line** (frontend houseTrade.utils.bottomLine, from the trade and its setup alone): "Don't buy now." /
   "Don't buy now — wait." + when and what decides it + the later call with its price and odds / "Buy now." + the entry
   from the setup, or "— but wait for an entry" when the chart has none. The header says WAIT when the call comes after a hold.
2. **His odds per horizon** — "Until Mar 8, 2027: rise 30%, fall 45%" (the trade's paths up / down). The network's
   "Near term: win …, lose …" lines show only on a company with no trade: they are what he worked from, not a second answer.
3. The story · **the odds day by day** (two small charts, near and long term, win − lose a day; groups have them too) ·
   the trade · the setup · what could lift / sink it. No questions.

**The odds rule** (prometheus/pricing.horizonNumbers): a BUY needs his paths up likelier than his paths down, a SELL the
reverse — else HOLD (QUBT's June BUY: 25% up to $12, 40% down; the average was carried by one long shot). Applied to the
live trades the same day (scripts/apply-odds-rule.mjs, a code version `rule_changed`): 18 horizons, 15 trades.

**Every company scored every day** (companyParts.scoreDaily — code only): the chart gains a point a day. The weekly run
still reviews, links and spreads the company questions, freezes the week's calls and keeps the week's score
(`scores_week`) the flags measure a move from.

## 9. Open, for Roy

None (2026-11-28): the write-up is the model's (§2.1), list names come in the code's order (§4.2), Atlas's Pythia
reads are switched off (§5). The switch-off goes in step 5, with Pythia's sleep.
