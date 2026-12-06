# App Spec

Behavioral contracts for the core domain. For the architecture overview + ASCII
flow diagrams see [README.md](README.md); for file layout see [CODE_MAP.md](CODE_MAP.md).

The app turns natural-language chat into **monitored trade ideas** that route to a
broker. Seven desks produce work — Axl (reception) · Mentor (`setup`, the trader) ·
Atlas (portfolio) · Argus (one name for Mentor; his scan lists archived 2026-11-09) · Prometheus (the house's trades, `situation_trades`; his chat desk RETIRED 2026-12-05, §11 of prometheus-company-layer.md) · Pythia (`industry_view`, `industry_assessment`) — plus Proteus (how a stock moves — a stored profile read by code, no desk since 2026-11-21) — and each
authored kind is watched by its desk's own background monitor. The `idea` execution tier
has no desk, so it is watched by two kind-blind loops instead (§2). One reconciler keeps
entity state honest against the broker. Nothing reaches a broker while its venue is shut
(§5). Every desk that can act on an account is handed the user's venue on every turn, and every account-bound
artifact belongs to one workspace (§8); three shared rules govern how they all speak
(§9), and all of it runs on exactly one instance (§10).

**Archived work is out of this spec.** One desk and its kind are frozen whole under
[`archive/`](archive/README.md), authored by nothing and watched by nothing, and are not described
here — that README is their spec. Some of their names survive in live code (a bot id, a hand-off
tag, a kind constant, a few dormant card builders); those are noted where they are load-bearing and
nowhere else. If the desk comes back, it comes back to this document with it.

**Minos, the legacy `idea` monitor, was DELETED** — not archived. The `idea` KIND stays, because it
is the execution tier every order rides. Its four capabilities were re-homed; see §2.

---

## 1. The `idea` kind — lifecycle

`idea` is the execution-tier kind served by `/api/trade-ideas`. **Portfolio holdings ride it**, so
everything below — the statuses, the condition tree, the execution path — is live, and is the
contract those callers hold. Nothing authors an `idea` conversationally: the authoring kind is
Mentor's `setup` (watched by Talos), and Atlas writes holdings straight to this kind through
`POST /api/trade-ideas/batch`. The tier has no desk of its own, so it is watched by two kind-blind
loops rather than by any agent's monitor — `entry.monitor` and `exit.monitor` (§2).

### Statuses

```
waiting ──► looking ──► hit ──► long / short ──► closed
                  │              │
                  └── resting ───┘   (broker-native stop entry)
```

| Status | Meaning |
|--------|---------|
| `waiting` | saved, entry conditions not yet actively watched (also the resting floor state) |
| `looking` | actively watched by `entry.monitor`; entry detection running on a rising edge |
| `resting` | a STOP working order is live at the broker; reconciler flips it to long/short on fill |
| `hit` | entry conditions met (or `immediate`); an order plan is built, awaiting user confirmation |
| `long` / `short` | position open; stop/TP condition trees + reconciler now govern it |
| `closed` | exited; `closedReason: 'stop' \| 'tp' \| ...`; a `trades` record is captured |

### Rules

- **Entry conditions met** → status `hit` → order plan built → user confirms via
  `POST /api/trade-ideas/:id/orders` → orders placed → status `long`/`short`.
- **Arm-time pre-flight.** When an idea is armed (→ `looking`), the update response carries
  `preEntry` when the entry level is **already held** on the last closed candle but the
  rising-edge won't fire (breakout already past). The frontend then prompts **Buy now / Edit /
  Reset**: *Buy now* force-triggers via `POST /api/trade-ideas/:id/trigger` (`triggerEntryNow`:
  → `hit` + built plan → normal confirm dialog); *Reset* re-arms `entryFloorAt=now` (the
  `resetPreEntry` PATCH flag) so only a fresh cross fires; *Edit* reopens the idea in chat.
- **Exits are always broker/stop-owned.** `touch` exit levels rest as broker closing orders
  (`positionId` reduce-only on hedging brokers); non-`touch` exits are watched by the software
  monitor (`exit.monitor` → `positionMonitor.checkPosition`) and closed via a market order when
  they fire. `protectionPlan.routeExits` makes that split, and the leaf TYPE is the only input.
- **A leg may be a bare price or a LADDER of them.** `applyPriceLevels` takes every shape of the
  same claim in ONE field per leg (`entry_price` / `stop_price` / `tp_price`): `185.5`,
  `[185.5, 182]`, `[{price:185.5, quantity:60}, 182]`, and `null`/`[]` to CLEAR the leg. Each
  readable rung expands to a `touch` leaf via `touchLeaf`; an unreadable rung is dropped alone
  rather than taking the good rungs with it. Authored conditions win — a stray price field never
  overwrites a condition someone wrote.
  - **Omitted `quantity` means "share the remainder", which `0` does not** — only a real slice is
    stamped. `_assignSlotQuantities` then splits the rest equally, residue to the first defaulted
    slot. Setups share the allocator, so a target ladder authored as zones sizes identically.
  - **A leg can never ask for more than the position.** Its rungs are alternatives that each close
    part of ONE position, so together they sum to it at most: three 50-lot stops behind a 100-lot
    position would close 150, and on a hedging account the excess does not bounce off the broker —
    it OPENS a position the other way, a protective order that puts on risk. It must be caught at
    ALLOCATION, because the reconciler's `_resyncExits` asks whether ONE order exceeds what remains
    and each of those three is comfortably under. Over-asking is **trimmed, never refused**: a
    partially sized stop beats no stop.
  - **Clearing a leg clears its TREE, not just the flat list.** `stop_conditions: []` used to empty
    only the array while `routeExits` read the tree, so "remove my stop" wrote a document showing no
    stop while handing the broker back the order the user had just taken off.
- **The reconciler is broker-authoritative.** On a reduce/close it asks the broker whether the
  position survived (`findOpenPosition`) before mutating idea state — it never closes an idea on a
  transient/unknown result.
- **Delete lock (every kind).** An entity holding a LIVE position (`long`/`short`) cannot be
  deleted — idea, setup and portfolio holding alike (`makeEntityCrud({ deleteLock:
  LIVE_POSITION })` → 409 `reason:'in_position'`). Deleting one would leave the position open at
  the broker with nothing describing it, so no monitor runs its stop. `hit` IS deletable (nothing
  is at the broker yet — only a parked order plan), and the client confirms intent first.
- **One reason → one answer.** Services refuse with a slug (`{ok:false, reason}`) and
  `api/_shared/reason.util.js` owns the slug→HTTP map, so no two kinds answer the same refusal
  differently. Refusal bodies are always `{ error, reason }` — branch on `reason`, never on prose.
- **Scheduled (timestamp) entries.** A regular idea whose entry is a `time` leaf enters on a
  wall-clock schedule — **not** an immediate trade: `saveIdea` only honours `immediate` when
  there is *no* gating entry condition (`resolveImmediate`). The agent converts the user's local
  clock time (browser `clientTz`) to absolute-UTC `after`/`before`. A pure time entry stays
  monitored even when the market is closed and defers as `awaiting_market`, surfacing the
  entry-confirm card at the next open (the market-open sweep, note `off_hours`). `updateIdea` refuses to
  revive a `closed` idea (`isClosedIdeaFrozen` → 409 `already_closed`).

---

## 2. Condition trees & evaluators

Entry / stop / TP are **condition trees**: AND/OR group nodes over typed leaves, evaluated by the
one shared `monitor.orchestrator.evaluateTree` — called by `entry.monitor` (entry, on an armed
entity), by `positionMonitor` under `exit.monitor` (stop/TP on an open position), and by Talos
(setup readiness). One evaluator, three callers: a second one is how two answers to the same
question start disagreeing.

**7 leaf types** (`monitoring/evaluators/*`):

| Type | Fires on | Notes |
|------|----------|-------|
| `touch` | price trading **at** a level, intrabar | direction-agnostic; becomes a native broker order for entries/exits |
| `structured` | a deterministic threshold at candle **close** | pure math, no LLM; subjects: price/volume + RSI/EMA/SMA/MACD/ATR/VWAP vs a number |
| `indicator` | a qualitative TA judgment (e.g. "bullish engulfing") | Haiku YES/NO over the candle+indicator table; `parsers/indicators.parser.js` supplies the shared `family(N)` grammar |
| `time` | a wall-clock `after`/`before` window | cheapest leaf; can skip the candle fetch; a pure time entry = a **scheduled (timestamp) entry** (see Rules) |
| `volume` | bar or cumulative volume threshold | `bar` = candle close; `cumulative` = intraday, session-anchored, ~1-min poll |
| `news` | an LLM judgment over recent news | Haiku YES/NO (`parseYesNo`) |
| `chart` | an LLM vision judgment over a chart image | Sonnet vision; most expensive |

- A leaf's **timeframe** resolves via `resolvePhaseTimeframe` (entry/stop/tp). Per-leaf pass/fail
  is persisted to `conditionStates` for the UI (both the tree path and the legacy flat-array path).
- Adding an 8th type = new `evaluators/<type>.evaluator.js` + wire into `_evalOne` + the parser.
- **Entry legs must currently hold (`requireHeld`).** On the entry path a `structured` leg fires
  only if it had a fresh rising edge since the floor **AND** the level is still held on the last
  candle — so a reverted breakout (e.g. "close above 1150 AND cumulative volume", price back below
  1150) can't keep an AND leg latched true until a lagging sibling turns true. Scoped to entry
  (stop/TP unaffected); only `structured` legs (`touch` rests as a broker/monitor order). The
  evaluator's `stateLevel` snapshot mode (crossAbove→"is above now") backs both this and the
  arm-time pre-flight.

### Who watches the execution tier — the four capabilities Minos held

Minos owned the entry poll, the exit poll, the invalidation monitor and the deferred-order sweep in
ONE tick, so switching it off in July took four capabilities down at once and nobody noticed for
weeks. They are now separate loops, each stoppable without the others — **one loop, one
capability**, and none of them tied to a desk's lifecycle:

| Capability | Owner | Contract |
|---|---|---|
| entry poll | `monitoring/entry.monitor.js` | selects `looking`, evaluates the entry tree, flips to `hit`, builds the order plan, posts the confirm card. Off-hours it parks at `awaiting_market` and lets the market-open sweep own the card (§5) |
| exit poll | `monitoring/exit.monitor.js` | selects `long`/`short` and calls `positionMonitor.checkPosition` on the residual leg — everything `routeExits` could NOT rest at the broker. Both idea-tier loops share one persisted cadence (`monitoring/monitorSchedule.util`), so they cannot disagree about when a document is due |
| deferred-order sweep | `monitoring/marketOpen.monitor.js` | kind-blind; the ONE drain for everything parked while the venue was shut |
| the invalidation ENVELOPE | **nobody — deleted** | see below |

- **Both polls exclude `setup`.** Talos owns setup readiness — the same question asked about zones —
  and already claims `monitor_state.next_check_at` on those documents. Two loops claiming one
  document would each push the other's schedule forward until the loser silently stopped running.
- **Talos is not a condition-tree loop, and it has no cadence.** A `setup` is read by a model on
  every candle close of the rung it watches, ahead of the close when a price guard fires
  (`monitoring/guardSweep.service.js`, a free range test on every poll), and ONLY where a condition
  was written in words — always pre-entry, and in position only on a leg the user made conditional
  (`watchedLegs`). A position whose every exit is a plain level is `monitor_state.dormant` and
  leaves the query: the broker holds the exits and the reconciler reports the close. Each read
  writes one row to the `journal` collection (§6), paged by `GET /api/setups/:id/journal`. The
  contract is `docs/desks/mentor-talos.md`.
- **The two polls cannot contend with each other** either: entry selects `looking`, exits select
  `long`/`short`, and a document is never both.
- **The rising edge is the point.** Entry evaluates with `requireHeld` against a floor
  (`entryFloorAt`), so a level already true when the user armed does not fire — otherwise every
  armed idea would trigger on its first wake. The corollary is that a breakout that happened BEFORE
  the arm can never fire at all, which is exactly what `preflightEntry` warns about at arm time.
  Arming therefore also NULLS `monitor_state.next_check_at`, or a re-armed idea would sleep up to
  four hours before its first look.
- **The exit pre-gate is load-bearing, not an optimisation.** Almost every live position is
  protected entirely by resting broker orders and has no monitored leg at all. `hasMonitoredWork`
  answers that BEFORE any IO, so those positions cost one Mongo write instead of three candle
  fetches — this loop sees every open position in the app, and we have throttled ourselves off our
  own price provider by polling once already.

### Invalidation (advisory, never executes)

**Invalidation is the SECOND AXIS, not a status.** A plan can go stale while it is still perfectly
well `looking`, so it is tracked orthogonally to the lifecycle: `INVALIDATION.DRIFTING` (soft,
running the wrong way, still alive) and `INVALIDATION.FIRED` (latched, awaiting the user), over
edges `lower | upper | time` (`services/entity/vocabulary.js`). It only INFORMS — **exits are always
stop-owned and invalidation never executes.**

- **On a `setup` it is Talos's validity gate**, and it is the live path. Talos fires a
  `setup_invalidation` card in FIVE flavours, and which one it is depends on what the user authored
  for that edge: `ran_away` (price ran past the level unfilled — offers *Re-draw with Mentor*, and
  names the continuation worth asking about), `ran_away_fyi` (the same miss where the scenario's
  `on_away` says `pass` — they already decided to let a missed trade go, so it asks nothing),
  `invalidated` (a close past the edge where the trade works — offers *Re-draw it*),
  `invalidated_fyi` (same event, but `on_break` said `notify_only`) and `stale_map` (the levels have
  drifted from where structure now sits). **Each edge has its own authored answer** — `on_break` for
  the adverse side, `on_away` for the favourable one, which has no default and which Generate refuses
  a range without (`missing_runaway_answer`). Scenarios are RIVALS, so the
  card says how many are still armed. **`revise` never redraws by itself**: the card waits in the user's Mentor chat
  (pending, pushed) until pressed or dismissed; the press reopens the setup in Mentor with its entries stage open and
  the turn told to redraw on today's chart (or say plainly there is no trade), and the regenerate closes the card
  (2026-11-03, docs/desks/mentor-talos.md).
- **The `idea` price ENVELOPE is gone.** ~~`monitoring/invalidation.monitor.js`~~ watched
  `idea.invalidation.range` and was deleted on 2026-08-18: the band was only ever authored by the
  Idea agent (deleted in July) and by an archived desk, Atlas never stamps one on a holding, and
  its only caller was Minos's tick. It had been watching a field nothing writes, for a kind nothing
  authors, since July. The `invalidation_alert` card can no longer fire. Reviving the envelope means
  first building something that authors the band.

### Social-chat notification cards (notify + route)

Major events are surfaced as typed cards in social chat via one funnel — `postCard(card)`
(`services/notifyCard.js`) → `postBotCard` (`api/chat/chat.service.js`; `sendBotMessage` is its
back-compat alias with no caller outside that file) → `chat_messages` → WebSocket →
`SocialChat/ChatWindow.jsx` dispatches by `type` to a card component. Each `botId` is the authoring
agent (`BOT_IDS` in `chat.service.js`; only Axl is conversational, the rest are notify-only feeds),
so a card reads "from Atlas" or "from Mentor". A kind picks its sender through the one `botForKind`
map, and a kind with no desk of its own (`idea` — see `RETIRED_BOT_IDS`) falls back to Axl rather
than posting into a feed nobody reads. An ARCHIVED desk keeps its id in `BOT_IDS` rather than
joining `RETIRED_BOT_IDS`: the cards already in a user's thread are real history and must keep
rendering with the brand that sent them. The card is the alert + a
clickable preview; the **existing action UI stays the destination** (deep-link, not embedded action).
Dismiss/handled state persists per-message.

A card carries one of **three action shapes** (`chat.service`): `cardActions(label)` — a primary and
a Dismiss, the usual two; `dismissOnly()` — a Dismiss and no primary, for a card that reports
something but asks for nothing, which keeps its pending/dismissed lifecycle so it stands in the feed
until cleared; and `actions: null` — inert, no lifecycle at all. The middle one exists because a
primary that opens nothing is worse than no primary: it switches a surface, the surface shows
whatever it was already showing, and the card reads as the agent answering it with someone else's
work. A label must also say what its primary DOES — two Prometheus cards both saying "Open coverage"
while only one started a revise turn was the same failure by another route. (2026-09-24)

| `type` | Event | Card actions → destination |
|---|---|---|
| `setup_invalidation` | Talos's validity gate on a `setup` — `ran_away` · `ran_away_fyi` · `invalidated` · `invalidated_fyi` · `stale_map` | Re-draw → Mentor, with the plan loaded; the FYI flavours carry NO action, because the user already answered that edge at build time. A runaway opens Mentor rather than asking nothing (2026-09-26): the honest outcomes are wait, a continuation measured on today's structure, or close it — and nobody should triage those on a blank chart while the move runs |
| `setup_manage` | Talos wants to change a position it is already in — `move_stop` · `add_leg` · `take_partial` · `exit_now`, and only the verbs the watched legs allow (`allowedVerdicts`) | Review → Mentor. `take_partial` names a watched target leg and carries that leg's own size. `add_leg` routes to the ORDER confirm, not the action endpoint — the leg is placed by confirming its order. (`let_run` was deleted 2026-09-17: a bare "let it run" is a `hold`, and moving a target out is an edit of the plan) |
| `portfolio_review` | Scheduled review due | Review → Atlas review mode |
| `manual_entry` / `manual_exit` | Broker-less fill needed | Inline FillCard (price/qty) — the one embedded-action card |
| `entry_confirm` | Entry triggered, confirm needed | → workspace + `OrderConfirmDialog`. The payload carries a `kind` — `idea` (entry.monitor) or `setup` (Talos). A setup card states the price at the read against the plan and the R:R it now carries (`drift`); its confirm re-prices at the press and is refused once with the live numbers (409 `price_moved`) when the market left the plan, the dialog then offering **Buy at market anyway** (`acceptPrice`); past the stop is final (409 `past_stop`, nothing to press) — since 2026-10-21 |
| `queue_ready` | The venue opened and something is waiting (`marketOpen.monitor`) | Open the queue → the Floor's **Queued** desk. ONE card per USER, from Axl (see §5). The one card **completed by opening** (`resolvesOn: 'open'`): it points at a batch, so it carries no `subject` a write could resolve it through, and the list itself is the live record of what is still owed |
| `market_brief_offer` | Daily broadcast offer, one per user per weekday (`marketBrief.notify.js`) | Get the brief → routes to **Axl**, who writes it in his thread · Dismiss |
| `industry_view` | RETIRED 2026-10-24 (Roy: "Pythia — stop posting cards"): Pythia posts no cards; her answers are read on the Forecasts board. Cards already posted still render. Was: a Pythia review CHANGED the house answer on a GICS sub-industry | Open industry → the Forecasts board — a READ. Every admin. Carries `industryViewId`, so it is superseded and completed like a coverage card |
| `pythia_engine_stale` | The engine's latest industry price run finished more than 8 days ago (`pythiaWeekly.checkEngine`, 2026-10-31, `docs/design/pythia-two-verdicts.md` §3) — ONE card per stale run, claimed on that run's week document | None — plain text (the chat's fallback bubble). Every admin |
| `coverage_event` | The coverage monitor's material verdict on a name — since 2026-10-25 only `validating` (the coverage monitor's gap classifier); the monitor and its service were DELETED 2026-12-05 (§11) — old cards still render. `target_hit` · `target_hit_early` · `diverging` post NO card: Prometheus re-models the name on his own and the `coverage_refreshed` card is the message (Roy: "only send a msg when it's done") | Since 2026-12-05 (§11): **Open company** — the company in the Forecast view, a READ, the card done on open (`closesOnOpen`). Was: Revise thesis, the revise doorway. Every admin |
| `coverage_refreshed` | A headless Prometheus run rewrote a name's coverage — Atlas's `<coverage_refresh>` hop mid-review, or the monitor's re-model. Posted no more since 2026-12-05 (§11: the hop queues the name to his trades, nobody pinged); old cards still render | Since 2026-12-05: Resume review when a portfolioId rides along (stays pending), else **Open company** — the Forecast view, done on open. Was: Resume review (→ Atlas, when a portfolioId rides along); **Open thesis** on a house re-model that stored something or kept the target — a READ, done on open (2026-10-25); Revise thesis on a user's hop; **Dismiss only** when it stored nothing — a refresh that wrote nothing has no read behind a button, and its "Open coverage" merely switched to a desk still showing the last name worked on there. The hop's card goes to the ONE user who asked; the scheduled re-model has no user and goes to every admin |
| `sleeve_sourced` | The research run finished the names a `<screen_request>` queued for a book's sleeve (`sleeveSource.service`) | Resume → Atlas, for the requester |

One card is **not about the user** — `market_brief_offer`. It announces a BROADCAST (the daily
brief), so the same text goes to everyone and mentions no position, account or holding; it fans out
over `listAllUserIds` and dedupes by reading the cards already posted rather than by a flag, so a
restart mid-fan-out resumes instead of double-posting. It is an **offer**: posted with no tokens
spent, the work only runs when someone confirms. Axl relays that same brief in chat via
`get_market_brief`.

The two HOUSE cards — `coverage_event` and the scheduled half of `coverage_refreshed` (neither posted since 2026-12-05)
(`industry_view` retired 2026-10-24: Pythia posts no cards; old ones still render) — describe an
artifact with no owner, so their audience is derived at
delivery: the admin roster, every time. There is no narrower audience left in the data (coverage
carries no `userId` since 2026-08-26), and the one card that tried to derive one from it went to
nobody for three weeks.

The strategy desk's reviews RUN rather than ask (since 2026-10-05): each answer is one industry's
description, checked against the measured numbers at publish, not a view that steers every book —
so the industry-view monitor reviews what is due headless, at most three an hour, and only when
`INDUSTRY_REVIEWS=true` (see `docs/desks/pythia-industries.md`).

Pythia's ASSESSMENTS (a verdict per industry and theme, `docs/design/pythia-assessment.md`) weigh where the money
goes: companies' own capex and buybacks, and since step 8 (`docs/design/pythia-money-flows.md`) insiders buying,
funds' 13F ownership and federal contract money — each measured by an engine job, shown to Pythia with how to
read it, frozen on the assessment and shown on the board. None of them is a forecast: the insider cluster failed
its 20-year test and is shown as a fact only, and crowding is untested. GEOPOLITICS (step 4,
`docs/design/pythia-geopolitics.md`) works the same way: the Caldara–Iacoviello index as each mapped risk's intensity
against its own ten years, and a reviewed map of which industries each risk hurts and helps — shown to Pythia, frozen
on the assessment, a board row and a weekly-scan trigger; the map's directions failed their history test and are shown
as hypotheses.

Since 2026-10-31 an industry assessment carries TWO answers (`docs/design/pythia-two-verdicts.md`): `verdict` is the
near term (swing · watch · avoid · no case) and `long_term` is its own yes / no call, reviewed monthly (due at 30 days,
a yes stands for 60). The long-term book — Argus's first look, house labels, Atlas's sleeves — reads the long-term call;
a hype run flags a yes ("stretched"), never denies it. While the engine's price run is stale the weekly monitor posts
the `pythia_engine_stale` card and runs a daily due pass on the old prices (long-term reviews, expired assessments,
watch dates only).

Confirming does not answer in the social chat: it resolves the card as read, routes to Axl, and
asks Axl for it as a turn in the user's chat session (`POST /api/sessions/:id/turn` with `brief: true`). A page of market prose does not
belong in a surface built for one-liners, and read in Axl's thread the obvious follow-up — "what
does that mean for my book?" — is the next thing the user types rather than a new journey. (The
answer to that follow-up still may not join the brief to their book; see the unbound tool above.)
The endpoint is a delivery dressed as a turn: no model runs on it, the brief goes out as one token
event, and the pacing the reader sees is the client's typewriter. The thread is per-mount, so the
brief is transient — it is re-askable, never re-read.

`entry_confirm` fires for paper/live idea entries (on `awaiting_confirm`), posted by
`entry.monitor`. **Manual** entries keep their own FillCard instead. When the trigger lands while
the venue is shut, `entry.monitor` parks the entity at `awaiting_market` and posts NOTHING — the
market-open sweep flips it to `awaiting_confirm` at the open and announces the whole batch with one
`queue_ready` card per user (§5), which is what replaced a per-desk per-kind fan-out that put two
cards in the same second.

`services/tradeNotify.service.js` also holds a few card builders whose only callers are under
`archive/`. They emit nothing and are documented in `archive/README.md`, not here.

### Axl reception hand-off: `<route>` vs `<edit>` vs `<show>`

Axl (the first voice of the session — `POST /api/sessions/:id/turn`) is where the user lands, so it is also the way in to the desks. It hands
them over with one of three tags, and they are different acts: a route names a **desk**, an edit names
a **document**, a show names a **page to read**.

- `<route>desk SYMBOL</route>` — NEW work. The FLOOR moves to that desk's agent, in the same session
  timeline (the unified chat — one chat, every desk). **Every single trade starts at Mentor** (2026-10-19):
  `assist`, and the legacy `trade` key lands there too; Mentor asks whether the user has a name or a setup
  and routes to Argus only when they have none — a route FROM Mentor TO Argus presets Argus to find ONE
  name and hand it back (`handBackOf`). Since 2026-11-09 that is the ONLY way in: Argus takes routes from Mentor alone.
  That hand-back route is followed even from Mentor's OPENING turn (Axl handed him the user's words) — once, as an
  opening, so Argus cannot route on; with no `<open>` it carries the user's words (2026-11-18: the floor moved to the
  picker and no turn ran). Argus's pick comes back through the chain (`argus_pick`); a pick he sends as
  `<route>assist X</route>`, or a route beside the pick tag, is taken as the pick and the route dropped (`_routeAsPick`);
  if the house-list gate then drops that pick, the route stands — the user still reaches the trader, with their words.
- `<open>…</open>` — the desk's FIRST TURN, in the user's own words, run as soon as the floor moves.
  Rides with a route (never with an edit, which resumes a conversation that already exists). A route
  from Axl with no `<open>` carries the user's own message instead (`ownWords`), so the desk always
  speaks first. This is the whole hand-off: Axl works out only what decides WHERE — one position or
  several — and everything else the user said travels as a sentence. Risk, horizon,
  constraints and benchmark are the receiving desk's own first phase, and asking at reception means
  answering twice. Replaced the `objectives` record (2026-08-05), which carried the job as structured
  fields, outlived the job it described, and reached every desk as "already established".
- `<edit>kind ID</edit>` — reopen something they ALREADY have, IN THE LIVE CHAT: its desk takes the floor
  with the conversation that built it loaded (the entity's sealed context, `agent_contexts`) and its work
  drawn in the side pane. Same destination as the list-surface pencil, by design: an edit reached from a
  sentence and an edit reached from a click are one edit.
- `<show>setup ID</show>` (2026-09-25) — open that setup's own DETAIL page: the chart
  with its levels drawn, the plan, the monitor's journal, the positions it holds. **It changes
  nothing**, which is what separates it from an edit — "what's going on with my NVDA setup" is a
  look, and answering it with an `<edit>` sent the user into Mentor re-planning a trade they only
  wanted to read. It carries no desk (a detail view belongs to none) and no opening (nothing is being
  said to anyone). The client resolves the handle through the same owner-scoped read every doorway
  uses (`entityResolve`), renders a BUTTON rather than opening by itself — on a desktop this ends in
  `window.open`, which outside a click is what a pop-up blocker exists to stop — and opens it through
  the ONE opener, so it lands on the pop-out window on a desktop and on the in-app full-screen page
  on a phone (§ *The detail surface*). One of the three per turn: a hand-off outranks a look, and the
  capture enforces that rather than the prompt. `SHOW_KINDS` holds ONE item kind, `setup`, and three
  SCREENS whose ref is optional: `ticket` (the order ticket, on a symbol), `heatmap` (Pythia's forecast heat
  map, on a company's industry when a symbol rides along) and `calendar` (the month of earnings, Fed days
  and IPOs) — the last two open BY THEMSELVES as the reply ends (Roy, 2026-10-19), the row keeping a button
  to open them again. The `idea` kind is alive and central — it is the execution tier and a holding IS an
  idea document — but nothing an agent reads ever names one (`get_watched_items` lists setups, books,
  coverage and queued; positions carry no entity id), and a kind a model cannot quote is a
  tag it can only emit wrong. The CLIENT still opens idea pages on a click — a different list for a
  different question.
- `<suggest>…</suggest>` — up to three follow-up questions the user can send with one click, offered
  as chips under the reply. They ride INSIDE the reply already streaming (no second model call, so no
  added latency), and `services/suggestions.service.js` owns the wire format — the tag, the capture,
  the cleaning, the cap of 3 — so one line wires any desk in and the client renders one thing. WHAT
  to suggest is the desk's own judgment and lives in its prompt; a shared "suggestion generator"
  would be the cross-desk unifier the house rule forbids. **Never on a routing turn**: the door Axl
  just opened IS the next step, and three questions beside it compete with the one thing he decided.
  Guarded three times over — the prompt asks, the agent drops them when a `route`/`edit` exists, and
  the controller re-gates at the contract tier. Zero suggestions is a normal turn; filler ("tell me
  more") teaches the user to stop reading the chips, and then the good ones go unread too.

| kind | desk | reopens in |
|---|---|---|
| `setup` | assist | Mentor — chat + worksheet restored |
| `portfolio` | portfolio | Atlas — **edit or review, decided by the book** (§3) |

`kind → desk` resolves server-side (`EDIT_KIND_DESKS`). The controller drops an unknown kind or a
malformed handle and the turn falls back to a plain reply — the same discipline as the desk gate.

The handle is the item's **id**, surfaced by `get_watched_items`, whose every row leads with
`[kind:id]`. A bare ticker (or a one-word book name) also resolves, but **only when it matches
exactly one item** — on two live NVDA setups a ticker is a coin flip, and losing it means editing a
different trade than the user meant, so ambiguity opens nothing. Resolution runs on the SERVER through
the owner-scoped lookup (`services/desks/entityLookup.js`), which is also the authorization: a ref that
isn't the user's own is inert. A desk holding other unsaved work asks first (set it aside, or keep
working). And an edit carries no `<open>` — the document arrives with its own conversation attached.

---

## 3. Portfolios

Authored by the **Portfolio Agent** ("Atlas", a session turn — `POST /api/sessions/:id/turn` with Atlas on the floor), which emits a
`<portfolio_plan>` sized server-side (`_sizePlan`: allocation ratios → live prices → quantities).
Saved as one idea per asset linked by `portfolioId` when the user presses Generate — the session's commit
(`POST /api/sessions/:id/act`) through `portfolioCommit.createBook`, the same service `POST /api/trade-ideas/batch` uses.
A book is built on GICS **sub-industry sleeves** from the house's industries for the mandate's horizon (no sector
rotation) — `docs/design/atlas-industry-sleeves.md`.

**On the situation network since 2026-12-02** (`docs/design/atlas-on-network.md`, Milestone A): a book is a CORE (the
long run, from `get_long_run_returns` — bonds from today's yields, US stocks from building blocks with Shiller's CAPE)
and a TACTICAL part led by the house's forecast for the book's window (`get_forecast` view `book`: the market, sectors,
calls with their drivers, shared stories). THE SPLIT is code (`bookSplit.service`): the horizon — under a year / 1–3 /
3–10 / 10+ years — sets it, the network's record scales the tactical part. The card asks the user's PREFERENCES (want /
avoid) or "Let's discuss it first" (talk, then Atlas's build). The plan is CHECKED by code (`allocationChecks.service`):
each holding's part, the split within 5pt, no holding under 2%, the 2020 / 2022 falls replayed on each holding's own
prices against the mandate's drawdown — a breach refuses the go and goes back to Atlas; a shared story past a third of
the tactical part and a crisis flag are said under the plan. Each holding keeps its `book` (part, sleeve, story, the
call at entry).

- Portfolio ideas start `waiting` with no entry conditions and carry `allocationRatio`.
- **Data tools (FMP Starter):** beyond quotes/risk/correlation, Atlas grounds decisions in `screen_candidates`
  (cross-universe discovery), `get_macro_snapshot` (Treasury curve + 2s10s, key economic indicators, sector
  rotation), and an enriched `get_fundamentals` (EV/EBITDA + FCF/earnings yield + ROIC and the forward analyst
  view — consensus target + buy/hold/sell split; ETF sector look-through). Used in both construction and review.
- **Construction** is gated at two decision points (lock mandate → present regime + architecture →
  then selection/sizing/plan flow); sizing enforces the mandate's hard constraints (max-position /
  sector caps, and the cash floor via a reduced `positionSize`, since `_sizePlan` re-normalizes ratios to 1.0).
- **Every placed name came out of house coverage** — since 2026-12-05 the house analyst's live trades
  (`get_coverage`: his main horizon's verdict and target, conviction = the odds of his UP scenarios, the gap vs the
  Street; filtered by sector / GICS industry — the mandate's school Atlas judges himself, no database filter) — except THE CORE'S ETFs, one per asset class of the long-run returns (bonds, cash, broad US stocks), which no
  analyst covers, and a sleeve's sector / industry / theme ETF when fewer than ~3 of its names pass the school (the
  network's call is its case; Roy 2026-12-02). A company is never exempt. A user's own named tickers (`<screen_request>` with `symbols`) go to the house analyst like any sleeve. Atlas has no screener. **An empty sleeve is SOURCED, not improvised:** Atlas emits one
  `<screen_request>` per empty sleeve and ends the turn; the server (`sleeveSource.service`) screens
  the sector under the school, puts each name he does not cover in **his queue** (his runs, the house's spend
  under his day's ceiling), settles the sleeve from his tick as they land, and posts the requester an Atlas card `sleeve_sourced` — "Resume build" —
  when every name is decided. Any role. (`<coverage_request>`, one user-named ticker queued for an admin's run, went
  with the research queue's manual side on 2026-10-31: an uncovered ticker is Prometheus's to cover at his desk.)
  `<coverage_refresh>` (a fresh look at a HELD name mid-review) puts the name in his queue — any role; nobody is
  pinged, his revised trade is in `get_coverage` on a later turn (2026-12-05).
- **A position's research basis** (2026-12-05, prometheus-company-layer.md §11 step 4): a fill freezes his main
  horizon's target and verdict (`research_basis`); the review flags his SELL (high), a BUY at the stamp gone to HOLD,
  his horizon ended, and — only for a target bought on a BUY — the price at it (medium); a steady HOLD is quiet (about
  the market, never a reason to act alone). Stamps from the old coverage were re-stamped once from his trades
  (2026-12-05), and every old stamp deleted the next day with the rest of it — only his coverage exists. A split restates his trades too (prometheus/split.js).
- **Review** runs in two modes on the same `reviewMode` stream: **in-position** (live P&L/drift →
  scoreboard + rebalance memo) and **pre-activation** (all-pending book, `~$0` notional — a pre-flight
  check before *Activate all*, no scoreboard). It is **thesis-anchored and data-grounded**: a **fingerprint**
  (`lastFingerprint` — book value, benchmark price, regime, per-holding weight+conviction) is captured at
  construction and each review close, so the review computes a **benchmark-relative scoreboard** (book vs its
  benchmark over the window) and a **regime then→now delta** (rendered into the review-state block by the
  server, not estimated by the model). The scheduled cadence (`reviewCadence`, `nextReviewAt`; Themis
  ticks hourly and reads each book once a day at the 21:00 UTC end-of-day anchor)
  **notifies only** — but the notification carries a cheap non-LLM **pre-check** (`computeReviewSignals` →
  `triggers[]`: conviction fell / regime shift / drift / benchmark lag / imminent earnings). *The
  conviction trigger was dead from the day it was written until §4: `STATE_PROJECTION` did not carry
  `conviction_history`, so the "then" conviction it compares against was null on every holding.* The full memo is
  generated only when the user opens the review (user-initiated via the bubble, the portfolio-row review
  action, the *Activate all* gate, or simply reopening a book that holds a position — see the next
  bullet). Nothing auto-executes — changes stay Accept-gated. Endpoints:
  `GET /pending-reviews`, `POST /:portfolioId/rebalance`, `POST /:portfolioId/complete-review`,
  `POST /:portfolioId/tranche`.
- **A new book goes in by TRANCHES** (atlas-on-network.md 6d, Roy 2026-12-02): the schedule is set by code from the
  horizon — under a year at once, 1–3 years in halves a month apart, 3–10 years in thirds over ~2 months, 10 years or
  more in thirds over ~3 months (Atlas may replace it, saying why) — and shown under the plan. Every holding takes its
  share of every tranche; the save is the first. A later tranche rings Themis's doorbell as its own `portfolio_tranche`
  card once its day comes (counted from the book going in): Confirm places its entries through the review's add step
  (the market gate, the industry cap, a Fill card on manual), Wait puts it off a week. A crisis flag on the market
  pauses it — said on the card; the user decides. Nothing goes in on the schedule alone.
- **The review watches the house's forecast** (atlas-on-network.md §9, step 9): once per CHANGE since the last review,
  the doorbell rings when the forecast turns a held sleeve or a held company to lose (the tactical part: recommend the
  exit; the core: an underweight, no sale), when its call on SPY / QQQ / IWM moves (the regime read), on a new crisis or
  upside flag on the market or a held sector (the next tranche pauses too), and when it turns against a preference the
  user stated. A sleeve no longer called to win, or a name off the list, is said at the next review without ringing. The
  core has its own review every January; the tactical part is reviewed weekly (a book under a year) or monthly. A review
  opens with what turned.
- **Live risk** (atlas-on-network.md §8, Roy 2026-12-02): the review measures the book's FALL FROM ITS PEAK on a return
  index (money added is not a gain) against the mandate's limit — past two-thirds it rings to say so and recommend one
  action, at the limit it recommends de-risking, the tactical part first; the user confirms. A TACTICAL holding keeps a
  price stop in its own swing (the house's quarterly σ stop, √2 wider on a far-window book, fixed at entry, shown under
  the plan); a CORE holding has none and leaves on its thesis. Weekly the build's limits are re-checked on the live
  weights — the stresses, a third of the book per industry or theme (a theme through its member names and ETF, also a
  hard limit on a new build), a third of the tactical part per story, and the core's 5/25 band — a breach rings with a
  trim recommended; the tactical part is never rebalanced to target.
- **Edit or review is the BOOK's call, never the caller's.** Every path that reopens a book — the
  three pencils (cards / table / Floor) and Axl's `<edit>portfolio` hand-off — goes through one
  client-side gate (`handleEditPortfolio` → `isPortfolioReview`, FE `tradeIdea.utils.js`):
  nothing in a position → the plan reopens as a construction **edit**, which sends every holding back
  to `waiting` until re-activated; any leg `long`/`short` → it opens as a **review** instead, because
  re-planning would take an open position off monitoring in order to rewrite a plan the market has
  already acted on. A caller may still FORCE a review (a due-review pencil, the review card, the
  *Activate all* gate); none can force a plain edit on a book holding a position. `hit` sits below the
  line — a parked order is not a position — so an activated-but-unfilled book still re-plans, and its
  pending orders stand down with it. The four paths disagreed before this gate existed: the lists
  forced a review only when one was DUE, the Floor pencil never did.
- **Activation is offered wherever a book is listed.** A built book sits at `waiting` doing nothing,
  so every list that shows one can send it live: the cards, the ideas table, and (since 2026-08-05)
  the Floor's portfolio row, which shows `waiting` on the row and reveals an Activate control on
  hover. All three open the same pre-activation gate (`ActivatePortfolioDialog` — *Review first* /
  *Activate now*) and share one meaning of activation (`activatePortfolio`, FE `tradeIdea.utils.js`):
  on a broker each `waiting` leg moves to its own activation status; in **manual** nothing flips and
  the N-leg entry card is posted instead, because with no broker to tell, moving a status would claim
  a position nobody opened. Offered only while EVERY leg is still waiting — a half-working book is
  managed leg by leg.
- Portfolio holdings are governed by the scheduled review, **not** by an intrabar invalidation
  watcher — which no longer exists for any kind (§2). A holding is an `idea` document, so it is
  still swept by `entry.monitor` (if it was armed with entry conditions) and by `exit.monitor` (if
  it carries a stop/TP leg the broker could not hold).

---

## 4. Scans

> **Archived 2026-11-09** (Roy): Argus's list-building chat and the scan list — the `<scan_list>`, `/api/scanner`,
> the investing profile, the radar cut and the *Research the top N* hand-off below are in `archive/`
> (`archive/README.md`). **Live:** the single-pick hand-off only — Mentor routes a user with no name to Argus
> (Mentor alone may: `registry.js` `routedFrom`), Argus emits `<argus_pick>`, the chain hands it back to Mentor.
> Old `scan` documents stay in Mongo, unread. **Since 2026-11-11 Argus is the PICKER** (§ Argus the picker, below);
> the rest of this section, from "The Scanner Agent" to the funnel, is the contract as it was.

The **Scanner Agent** ("Argus", a session turn with Argus on the floor) emits a `<scan_list>` (normalized:
uppercased tickers, guaranteed period/thesis/direction/signals). A scan is a watchlist of
candidates (`{ ticker, direction, thesis, analysis, signals, conviction, sources }`), not ideas.
CRUD was at ~~`/api/scanner/scans`~~ (`PUT` to update; archived). A user promotes a candidate into **Mentor**, where
the same funnel converges to a single pick and becomes a monitored `setup`. The wire tag for that
hand-off is `<argus_pick>` — it was `<kairos_pick>`, named for the desk that first received it,
until Kairos was deleted on 2026-11-10 and both repos renamed it together.

The other way out of Argus is **Prometheus**: an investing list goes there by the app's own button
(top N to research), a single name by clicking it on a saved list — or by **asking in the chat**
("send NVDA to Prometheus"), which is the desk-to-desk hand-off every desk has (below).

### Specialists answer through Axl — they never hold the floor (2026-11-20)

[docs/design/modes-and-builders.md](docs/design/modes-and-builders.md) §3 (steps 1–2 built). The roles that ANSWER — the
event analyst (`echo`, DELETED 2026-11-30; the technical analyst `proteus` too until 2026-11-21, when Proteus stopped being a desk) — were Axl's
SUBAGENTS (registry `subagent`); none is left (the analyst, once ASKABLE, was RETIRED 2026-12-05). Axl calls
`ask_specialist { specialist, question, companies: [{ticker, name}], context }` (`services/desks/subagent.js`); the role
runs its own desk inside Axl's turn, streams as itself ("Axl · Event analyst"), and its reply is kept as its own row
(`ref.via: 'axl'`), which Axl's next turns read, labelled. The floor never moves: "show me the hotlist" after an event
answer is Axl's (the ANT chat, 2026-11-19). `companies` is required with the NAME — a bare "ANT" was read as Ant Group.
A turn addressed to a subagent ("@role", a floor an older session left on one) goes to Axl with `input.via`, who asks it
(a floor left on the deleted Echo is plain Axl's); "@stock picker" goes to Axl too (the user never chats with the
stock picker — only the trader's hand-off reaches him). (Mentor's hand-off to the technical analyst went with Proteus's desk
2026-11-21 — Mentor reads the profile in his context and asks `get_levels_for`.) (The event analyst's background maps went with Echo,
2026-11-30.) The analyst (`research`) was RETIRED 2026-12-05 (§11): his key stays for old messages; a floor or @ left on him is Axl's.

### Modes and builders — questions up front, the build in the background (2026-11-20)

[docs/design/modes-and-builders.md](docs/design/modes-and-builders.md) steps 3–9. The chat has a MODE — General (Axl) or a
BUILDER: the trader, the portfolio manager (the analyst until 2026-12-05), or the Forecast question. It is derived from the floor (`desks/modes.js` `modeOf`), shown and
switched by the picker in the prompt box (`POST /api/sessions/:id/mode`), and switched by Axl when the user asks to build.

- **Two lanes** (`turnLock.laneKey`): Axl's turns (and the mode switch) on `${sessionId}#axl`; every desk turn, chain step,
  commit and seal on the session's own key — the chat is free while a builder works. An Axl turn never ends, pauses or
  advances a desk's chain.
- **Questions up front** (`desks/questions.js`, `desks/asking.js`, `POST /answers`): a NEW trade or book asks everything on
  ONE card built by code — the trader: name (or "Find one for me"), account, size, risk, minimum R:R, scenarios, what to
  do if it breaks, decide-or-ask; the portfolio manager: the objective, horizon, drawdown, capital, preferences (or
  "Let's discuss it first"), account(s), decide-or-ask. Typing instead sets it
  aside. A portfolio REVIEW asks nothing.
- **The build in the background** (`desks/builds.js`, on the builder's state: queued / building / awaiting / ready /
  failed — one at a time): the chat goes back to General; the build's turns keep no floor and their rows (and the lines
  said for it) carry `ref.build` — the work pane's, not the chat's; the card's account(s) ride every turn of it. A turn
  that stops on a statement is carried on (`carry`, ≤3); one that asks pauses on a card above the prompt box (`mid`); a
  build is READY on its builder's own "done" (`generatable`: a trade's readiness, a sized plan, a review's verdict) — `<go>` never saves on its own. "Find one for me" asks the stock picker headless for two or
  three names (`<argus_candidates>`, gated to the house's lists) and a card picks one (`desks/candidates.js`).
- **The summary** (client `BuildSummary`): Watch summary → the builder's reasoning and the live trade chart → Confirm
  (save and arm a trade, generate a book, ACCEPT a review), Change (`POST /build`, rebuilt in the
  background), Dismiss (the queued build starts). Older than 30 min → Recheck first. A failed build → Retry.
- **An open build stays open until the user presses one of its buttons** (M20, Roy 2026-12-02 — trader, portfolio
  manager; any status). Back with Axl its buttons are in its builder's pane, which cannot be closed or hidden
  (a phone's sheet may be lowered); on its own floor a ready / declined / failed build's are the chat's bar instead. A
  new build of that builder (a route's opening, a hand-off, a reopen) and New session are refused `build_open` —
  "Finish the open … build first — Generate or Dismiss it" — and the pane opens on it. Dismiss works with nothing on the
  table yet, and a turn of a dismissed build that ends later is dropped by its build id. **The trader's unsaved setup
  built in words** (no build — the user typed over the card) holds the same way for ANOTHER name: a hand-off or route of
  one is refused "Finish the open LLY setup first — Generate or Discard it" (M20 (d), 2026-12-04). A hand-off onto a
  question card left open asks about the new name: the old card is set aside and its hand-off is left out of the
  trader's history.
- **Axl knows the builds** (their lines in his turn) and points a change to the builder's mode.
- **Coverage is every user's to save** (M17, 2026-11-20): Initiate and Update are no longer admin-only; a coverage any user
  saves is the house's.

### Desk-to-desk hand-off, by the user's ask (2026-09-18)

**A question asked at the wrong desk goes back to Axl (2026-11-13).** After Axl hands the user to a desk, that desk
holds the floor and answers what they type next. When the question is plainly another desk's ("is NVDA a good business?"
at Mentor), the desk says one line and hands it back — `<route>reception</route>` with the user's question — and Axl
answers it or sends it on, at once, without the user retyping. Routing judgment stays Axl's; a desk still routes
straight to a desk the user names ("build me the trade" → Mentor). At most two automatic turns (desk → Axl → desk),
never a loop; Pythia, in her own session, does not hand back.

Any desk can send the user to any other desk with a name, on request. The mechanism is the one Axl
has always routed with, shared (`services/routing.util.js`): the desk's reply carries
`<route>desk SYMBOL</route>` + `<open>…</open>`; the controller validates it for this user
(`routeFields`: known desk, admin desks only for admins, a plausible symbol, an opening only with a
desk); the client offers a **Go to {brand} · SYMBOL** / **Not now** bubble (`RouteOffer`) and lands
the press on the same doorway reception uses (`handleRoute` → `handleAxlPick`). **Nothing
structured crosses.** The `<open>` is the receiving desk's first turn, in prose, written by the
SENDER: the user's ask plus what it found on the name — because the desk cannot see the sender's
chat, and a sentence needs no schema and cannot be mistaken for a settled parameter. Each desk's
spine carries one shared rule (`buildRouteRule`): the routable desks minus its own, never Pythia,
and Argus only on Mentor's (since 2026-11-09 a desk may name the only senders it takes — `routedFrom`), and **only when the user asked** — one hand-off per turn, say where they are going, the
block is the hand-off. The automatic conveyor hops (`argus_pick`, sleeve sourcing) keep their
artifact kinds: they carry fields the receiver's UI needs; a user's ask is a sentence.

Argus runs a **systematic-discovery funnel** — candidates come from grounded sources, never
model memory. Phase 2 casts a wide net (`screen_candidates`, `get_market_movers`,
`get_sector_snapshot`, `get_analyst_actions`, `web_search`) then coarse-triages via
`get_price_action`; Phase 3 narrows survivors with a `get_candles`/`get_indicators` baseline plus
angle-triggered tools (fundamentals, positioning, cycle, `get_orderblocks`/`get_false_breaks`) and
`get_chart` (KLineChart image, model-only) reserved for the top shortlist; Phase 4 emits the ranked
list. Via the single-pick hand-off (see above) the same funnel converges to one name. *(Archived: see below.)*

### Argus the picker, the day boards, and Prometheus's read before a build (2026-11-11)

[docs/design/argus-rework.md](docs/design/argus-rework.md) — one job per desk: Argus PICKS, Prometheus reads the
fundamentals, Mentor trades.

- **Argus picks from a list, never the market.** `get_horizon_list` (`services/tools/horizonList.tools.js`) gives
  him the house's list for the horizon: intraday / day → today's latest **day board**; short term swing → **This
  week**; swing / long term → the house's **Swing / Long term** Buys with Prometheus's target and the timing read.
  The pick gate is code (`scanner.agent.service`): an `<argus_pick>` not shown this turn gets a second look at every
  house list today, and is otherwise dropped with a line under the reply ("give Mentor the name yourself"). An empty
  list says why (SPY under its 200-day: the house does not short yet) and no pick is made.
- **The day boards and This week were DELETED on 2026-11-29 with the Hotlist** (docs/design/forecast-view.md §8c): the
  house keeps no intraday or short term swing list.
- **Prometheus's read before Mentor builds** (`services/mentorReads.service.js`). Once the build has a name and a
  CONFIRMED horizon: his live trade (since 2026-12-05 the only read — prometheus-company-layer.md §11) for swing /
  long term; none for short term swing or intraday. A missing
  read is put in his queue (the session on the row); it **waits in line** and
  Mentor says how many names are ahead. When it lands the chain hands it to Mentor and his turn runs. Mentor
  validates with it; a read **against** the trade is said plainly and the user asked once — their call. While the read
  runs, **Generate is held**: readiness is dark and the press answers `read_pending` (409). A name read this way
  enters the network like any other.
- **A day trade (intraday · day) — 2026-11-14.** No analyst read is asked for or waited on: the technical read and the
  chart decide it, read from the hand-off's own name and horizon on the first turn (Mentor's context says NO ANALYST
  READ). The trader's read of how it trades is by horizon (5-minute / 1-hour views). The trade is drawn on the
  **1-hour chart** (`get_price_structure` `hour`: closed regular-session hourly bars, no break scenario, no deeper
  stop) — test 4's survivor: the 1-hour stop tied the daily, the 5- and 15-minute did worse, and no day-trade entry
  showed an edge (tests 4–4f, docs/design/stock-playbook.md; Mentor never calls a day trade tested better). The
  opening says strength on the 15m and 1h and a 1-hour close under the stop; the trade monitor breaks it on a 1-hour
  close (`breakRung`) and paces it on the 1h / 15m; an intraday trade's time exit is the session's close.
- **What the user sees while experts work** (2026-11-14). A cold name being measured shows "Measuring how it trades…";
  a read queued for the build shows a status line in the chat ("The analyst is reading X for the swing trade — N names
  ahead in line · asked HH:MM. The build carries on when it lands.") until it lands — the session's `waiting` map,
  live over the session channel and in its replay.

### Mentor, one way — the experts decide the trade, the user decides how much (2026-11-12)

[docs/design/argus-rework.md](docs/design/argus-rework.md) §2.2–§2.3.

- **One way to build, never named.** `mentorMode.resolveMode` always gives the one build (`trade_mode: "thesis"`,
  internal); no lens, mode or "risk-based" in anything the user sees; no setup read of the user's words. Their own
  LEVELS are talked through inside it; their own METHOD is Daedalus's (coming — Mentor says so).
- **"Let's trade TSLA."** No direction or horizon is asked. The DECIDING read (`mentorReads`, horizon `null`):
  his live trade (since 2026-12-05; his own revision pass decides when he looks again); the technical profile beside it (Proteus v2, `stockProfile.service` on the trade's scale —
since 2026-11-21 no expert line of its own). The name comes from the
  worksheet, the seed, or Mentor's own `<asset>` tag (a first reply has no worksheet). A fresh read is handed to Mentor
  at once (`askRead` → `readSettled`); a missing one waits in line as before. Prometheus's read posts one dated line. Mentor
  says whether it is a LONG now (long only, for now) and on which horizon — which must fit the trade that can be built
  (a day trade only when the entry can fill today). A read AGAINST the trade is a warning the user may override —
  said in one line, never a question of its own (their three numbers are their yes).
- **Three numbers, then their choice.** Position size, risk, R:R → `size_position` (does the account carry it) →
  "all the way, or step by step?". The numbers settle the opening (the horizon checked against where their numbers put
  the entry first); "all the way" alone hands Mentor the gates (`waiver`) — step by step keeps them the user's. Their numbers are the limits (risk ÷ size, the R:R) and the size. Defaults: A + B,
  Mentor's `valid_until`, `on_away: revise`. Price over the max entry → built anyway, waiting at it; no price meets the
  R:R → no setup.
- **The go.** Mentor ends with `<go>{position_size, risk, rr}</go>`; the chain runner's `deskGo` presses
  `generateArmed` through the commit pipe's HELD entry (`act.actHeld` — the turn already holds the session lock) with
  the turn's marked accounts (or the ones kept while a read held it, `go_pending` — for THAT name only). Saved AND
  armed; the session ends "saved and armed … watching" (`ref.armed` on the line). Saved but not armed → the new session
  says why; a go that fails says so. Nothing reaches a broker: an armed setup's entry is still a card to confirm.
  The go is said on the turn that completes the worksheet — CODE checks it; refused (something missing) → the reason
  under the reply and the build carried back to Mentor to fix and go again (within the carry limit).
- **Atlas** asks the mandate once (capital required — the go refuses without `positionSize`; and a plan that breaks the
  allocation checks' hard limits, each said, carried back to fix), builds straight through
  (no sign-off, AVOID left out) and `<go>` generates the book (`generate`, the marked accounts); activating it stays the
  user's press. A book they already hold: Atlas's `<adopt>` opens the adopt grid (as Axl's adopt hint does).
  A turn CUT SHORT by the tool budget that already holds a SIZED plan for a new book is his go too (`_atlasGo` — the
  prompt's own rule, held in code): carrying it on only re-gathered and re-planned the same book (2026-11-18: three
  carries, no go). Not when the reply asks the user something, nor while work is still out (sleeves sent to the picker,
  or a route on the turn); the go step's gates are unchanged.
- **The lists follow a go.** A go commits on the server and ends the session; the client sees the session archive and
  announces every desk's change event (`announceCommitted` — Your trades, Your portfolios, coverage), so the new trade
  or book is listed at once, not at the next poll. A press from the pane announces its own desk's the same way.
- **Auto-continue.** A turn cut short by the tool budget (the provider's `onBudgetSpent`) is carried on by the runner
  (`carryOn`): the same desk's next turn, queued, at most 3 in a row — reset only when the user speaks. Not when the
  reply ended asking the user something (`endsAsking`), nor when the user's own turn is already queued.
- **Each deciding read is handed to Mentor once** per session and name, fresh or landed; a hand-off ends the turn's
  after-work (the new chain is not overwritten).
- **No cards inside Mentor's own read chain** — no "paused" / "needs your call"; the chain just ends.
- **The chat shows each thing once** (Roy, 2026-11-12: "hide all duplicates in all agents"): a hand-off row shows only
  who passed the work to whom ("Prometheus → Mentor", "Mentor carries on") — its brief is the receiving desk's and stays
  on the row for it and History. A reply that was only a chart gets one line naming it, so it survives a reload and the
  desk knows what it already showed.
- **Work panes show the entity being built**, with only the commit actions (Mentor: the setup + Generate / Discard,
  Arm / Leave, Update / Later; Atlas: the book, thesis shown; Prometheus: the draft, always open). No chips, gate cards
  or tables — Mentor asks in words.

### Proteus — how a stock moves, in its own σ (v2, 2026-11-21)

[docs/design/proteus-v2.md](docs/design/proteus-v2.md) — rebuilt after the labs of [proteus.md](docs/design/proteus.md)
§10.12–10.21 found no dependable entry signal on daily bars. **Proteus is a stored PROFILE, read by code — no desk, no
chat, no subagent** (P1): the ~~`proteus`~~ desk, its pipeline ~~`technicals`~~, Axl's ~~`technical_analyst`~~, the tools
~~`get_behaviour_profile`~~ / ~~`check_elliott_count`~~ and the old engine are deleted (§6). Old chat rows by `proteus` still
render (a history-only label in the frontend).

- **The profile** (`services/stockProfile.engine.js`, pure): eight measures, all in the stock's own σ — σ, the swing scale
  (runs and pullbacks), the noise (the counter-move inside a move that CONTINUED — the depth a stop must clear), the
  natural levels per side (stop past the noise, target the run ~70% of runs reach), their implied reward : risk with its
  record, trend or revert, the stretch from the line, the regime now. Every record line carries its count; under 10 (8
  swings) it says "too few to say". A DESCRIPTION, never a rule that beats holding.
- **Three scales** (P6): **day** (15-minute bars from the 5-minute, ~3 months; a session's σ; resolves by the close) ·
  **swing** (daily, ~10 years FMP; a month's σ; 1-year cap) · **long** (weekly built from the daily; a quarter's σ; 2-year
  cap). The horizon picks the scale (`scaleOf`); a scale without enough bars never borrows from another.
- **Like coverage** (P2, `services/stockProfile.service.js`): one profile per symbol, the house's (binds to no account), in
  `stock_profiles`; valid 7 days (the day scale 1 day). Missing or stale → built inline from the bars, code only, seconds,
  only the scales asked. Only the profile is kept, never the bars. No background queue — the day boards', Pythia's weekly
  and Echo's (deleted 2026-11-30) profile queues were dropped.
- **One text form** (`services/stockProfile.format.js`): `profileBrief` · `scaleLines` · `levelsBrief` · `rowLines`.
- **Axl** (`get_company_view`, `companyView.service`): the swing and long-term lines, said as "our technical read".
- **Mentor** (`mentor.desk` `_proteusRead` → `mentor.agent` "THE TECHNICAL READ"): the profile on the trade's scale in his
  context, no line of its own in the chat; "ITS NOISE" checks the turn's stop against the side's natural stop.
  `get_levels_for { ticker, ratio, horizon, side }` (P3): the user's "I want 3:1" → the stop at the noise, the target
  ratio × the stop, in prices from the last close, with how often that pair's target came first. It never refuses a
  ratio; the trade stays Mentor's.

---

## 5. Broker & paper routing

All trading goes through `broker.service.js` → `getBrokerAdapter(type)` → an adapter implementing
the `BrokerAdapter` contract. **Consumers branch on `capabilities()` flags, never on broker name.**

| Broker | Status | Trading |
|--------|--------|---------|
| `ctrader` | live | full — OAuth+REST for accounts, ProtoOA WebSocket for orders/positions/exec (`nativeProtection` true); serves candles via trendbars (`ohlcv` true) |
| `paper` | live | full — virtual venue, fills against the live price feed (`nativeProtection` false → exits rest as `positionId` closing orders) |
| `manual` | live | none by the app — `trading` false, **`selfExecuted` true**: real money at an institution we cannot reach, so the USER places the order and confirms the fill. Reuses paper's virtual store (`mode:'manual'`) for reads and marks |
| `ibkr` | in progress | data-only over IB Gateway / TWS socket (`@stoqey/ib`; `ohlcv` true, trading false) — **paused; do not extend without asking** |

**`selfExecuted` is how a venue says who trades at it**, and it is what keeps `manual` from needing
a special case anywhere. Two derived questions live in `services/venue.resolve.service.js`, so the
answer arrives with the adapter rather than from a list beside the caller:

- `isSelfExecuted(broker)` — post a fill card instead of sending an order.
- `isBindableVenue(broker)` — may an entity bind here at all? `trading || selfExecuted`: either the
  app can place the order or the account holder will, and either one means the entity has a future.
  This replaced a hard-coded `['ctrader','paper','manual']` in `setups.service` — correct today and
  wrong in the direction nobody notices, since the day IBKR's trading flips on that list would have
  answered `no_venue` to every Generate. IBKR is refused today because it can do NEITHER (unwired,
  not hand-traded), and the test pinning that refusal is written to fail when its trading capability
  is turned on, so the reminder lands on the line to delete.

`capabilities()` is an **exhaustive literal** per adapter, never a spread of the base — an omitted
flag reads `undefined`, which is not `false` at every call site.

**Connection is each adapter's own answer.** `listConnections` asks every registered adapter's
`isConnected` and never special-cases a venue by name: cTrader = a saved refresh token, IBKR = saved
gateway coordinates (no dial), **paper = the paper-mode toggle** (`connections.paper` IS the
workspace switch — owning a paper account with the mode off is not "connected"), manual = owns ≥1
manual account. Every answer is one cheap read; a venue whose read fails reports not-connected and
logs it. **Reads never create:** a user with no account in a virtual mode gets an empty list / 404
from the account routes; the account is created by the toggle (`PUT /api/paper/mode`) or an
explicit create.

**A missing or expired BROKER session answers `424` (Failed Dependency), never `401`.** 401 is the
app's own login code and the client treats every 401 as "your session expired". The broker being
unreachable is a failed dependency, and the message names the broker ("cTrader session expired —
please reconnect").

### Echo — who an event reaches (2026-11-19) — DELETED 2026-11-30

Roy: "we don't need echo and event driven". The event analyst, his pipeline (intake, chain map, score, day-5 check, wave
watch, grades), his loops (`echoReads`, `echoPipeline`), `/api/forecast/echo`, the Forecast view's Event driven tab and
Mentor's Echo hand-off are gone, code and data (`scripts/delete-echo.mjs`; the history is in
[echo-pipeline.md](docs/design/echo-pipeline.md) and [echo-desk.md](docs/design/echo-desk.md)). KEPT: the Federal
Register, FMP news and defense-award readers (`services/situation/intake.js`, the situation network's) and `sectorEtf`
(`services/situation/market.js`, Prometheus's calls' sector yardstick). `research_queue` keeps the `echo` source so
his old rows validate.

### The situation network — what is next, scored over every path (2026-11-23)

**Design** [docs/design/situation-network.md](docs/design/situation-network.md), **plan**
[situation-network-plan.md](docs/design/situation-network-plan.md). Not a desk: a house job (`services/situation/`) with
Axl as its voice and a board, for an **allow-list** only (`SITUATION_USERS`: Roy and Marce during the forward test —
`canSeeSituation`, never the admin role; everyone else gets no tool, no menu, a 404). Industries only; the company stage
is deferred.

- **The state** (`state.js`): a dated snapshot — regime, prices, money and calendar by code (`state.data.js`), policy,
  stories and geopolitics by one Opus call over the week's dated news (`news.js`: the intake readers in `intake.js` + web news); every item
  dated, sourced, fact or reading; no "priced in". It asks 15–35 questions.
- **The network** (`network.js`, `propagate.js`): three runs → median probabilities, signposts, givens (trees), links
  branch → option as log-odds shifts. Cap of 20 OPEN nodes; settled nodes outside it with a dormant branch; a dropped list
  with reasons. A link moves its target by how far its source MOVED since the target was set; spreading runs until it
  settles (≤ 10 rounds).
- **Industries** (`exposure.js`, `industries.js`): each branch mapped to ≤ 8 industries from measured exposure (beta, the
  10-year / Brent / dollar slopes) and past reactions (declared events; `industry_reactions`); 5000 seeded samples of the
  network give each industry's chance of winning and losing, its size and agreement. No trades: would-be entries at
  30/50/70% are logged.
- **The loop** (`watch.js`, `monitoring/situationNetwork.monitor.service.js`, opt-in `SITUATION_NETWORK`): first build,
  weekly update, monthly rebuild (fresh questions arrive as candidates — node identity carries on), a three-hourly news
  triage that may call one event update a day inside `SITUATION_WEEKLY_USD` ($10). Every update logs a decision per
  news item (moves / new option / new question / resolves / outside / none), wakes dormant branches (early warnings, beside
  the scores) and holds the cap.
- **Roy's review** (`review.js`): a card after each run (moved > 10 points, drift since his last review, new, woken,
  resolved); silence accepts; an override is a new run with both numbers logged.
- **The forward test** (`scorecard.js`, `control.js`): Brier against equal odds, calibration, industry long − short at 3
  and 6 months, the plain-question control; the pass rule declared before the start.
- **The sector layer** ([situation-network-layers.md](docs/design/situation-network-layers.md), 2026-11-23; on with the
  network, `SITUATION_SECTORS=off` for macro only): under the macro layer, one small state per GICS sector (`sectorState.js`:
  the macro backdrop and its prices by code; its own news — two GNews topics, two Federal Register terms, FMP news on its
  largest names — policy, calendar and 1–6 questions) grown into its own trees at 3 open questions per sector (30 across
  sectors). ONE network: links cross layers (macro → sector, sector → sector, sector → macro); a sector question reaching 3+
  sectors is promoted to macro. A weekly update runs the macro call and one call per sector; the triage names the layers an
  event touches. Every weekly update REWRITES the descriptions (macro, then each sector) from the week's news and the live
  questions, so the picture never lags the network. A promoted question keeps its origin: graded, and counted in
  "macro alone", by the layer it was born in. Industries are scored over both layers and over the macro layer alone;
  the scorecard grades each layer.
  MISSING OUTCOMES (docs/design/situation-network-outcomes.md, 2026-11-24): every weekly update and rebuild runs a separate
  review that attacks each question's options (a plausible outcome missing, or two lumped that move industries differently)
  and adds the option or rewords the question; an added option is mapped and linked like any. At resolution the update
  checks what happened against what the option ASSUMED: a mismatch is added as its own option, resolved to, and flagged
  NOT FORESEEN; the scorecard counts such questions (a forecast that lacked the winning option is graded as 0% on it). A
  macro call's "outside" story names its sectors and is routed to those sectors' calls (the macro call runs first).
  A network built before the layer gets it added (a `sectors` run). The board filters by layer.
- **The app**: `/api/situation` (`/access` for everyone; the rest gated), Axl's `get_situation`, the Floor's Situation board.

### The house's analyst as the company layer (2026-12-04; THE coverage since 2026-12-05, no flag)

**Design** [docs/design/prometheus-company-layer.md](docs/design/prometheus-company-layer.md). Since 2026-12-05 (§11) it IS the coverage — a name is covered only if
he has a live trade on it; the old coverage, its monitor and scorecard stopped (deleted at §11 steps 6–7). On a process
that runs the company layer, the network's named names — win and lose — go to his queue and
each becomes a TRADE: 1–4 dated horizons, scenarios priced in code on the network's questions (and his own, written into
it), a PT, a band, BUY · HOLD · SELL, a story. Users see it where coverage showed: the Forecast view's company page, the
Book (Covered, Swing, Long term; a SELL handed to the trader is a short), Axl's company view, and the trader's reads. A
name with no trade: the trader's build queues his run; **Axl offers to ask the forecast** (no run of its own); a
Forecast-mode company question is a run under the day's ceiling. He looks again on triggers (revision.js, daily), and is
graded at each horizon's end against SPY (`GET /api/situation/prometheus/grades`, admin). `PROMETHEUS_DAILY_USD` is
the day's ceiling; **"0" writes nothing of his at all** (Roy, 2026-12-04 — local drives run on the network prod reads).
A reader (prod) runs none of it: its tick only hands the trader's waiting reads on; his queue, grades and calibration
are `situation_` collections, so they are the source's.

### Off-hours: nothing executes while the venue is shut

**RULE (2026-08-07): nothing executes off-hours, paper included.** A real market order cannot fill
into a shut market, and a simulation that fills anyway — at yesterday's close — is not simulating
anything. A decision confirmed while the venue is closed is **queued**, the user is told so at the
moment they act, and they execute it from a list at the open. Full design:
[docs/architecture/off-hours-queue.md](docs/architecture/off-hours-queue.md).

- **One gate, one place.** `executionGate.deferIfClosed({ userId, asset, assetClass, origin, action })`
  → `{ deferred:false }` (proceed) or `{ deferred:true, id, nextOpenMs }` (queued — **do not touch the
  broker**). Every path about to send an order asks it. It replaced five call sites that each decided
  hours policy and disagreed: two refused, one deferred, and the review's add/trim/exit fired blind
  into a closed market. It ENQUEUES rather than merely refusing — refusing alone loses the decision.
- **A queued action is an intent with no entity of its own** (`pending_actions`). Deliberately not an
  `orderState` flag: `awaiting_market` means one specific thing ("this entity carries a pending
  ENTRY plan") and cannot hold two intents for one holding. `enqueue` is idempotent per
  `(user, entity, verb)` while the row is open.
- **Cancelling reaches back into the desk that decided.** `originRegistry` holds one `execute` +
  `cancel` per origin (`portfolio_item · setup · idea`), keyed not switched; the gate
  **refuses to queue an unregistered origin**, so nobody can ship a queued item whose desk could
  never be told it was cancelled (an Atlas holding records the refusal in `rebalance_history`, or the
  next review re-proposes the identical trim).
- **`queuedBy` is the dispatch, not the verb.** A holding carries BOTH a review's exit and a
  monitor's and both spell `exit` — but a monitor's can be a SLICE (a scaled target carrying one leg),
  and `_exitItem` closes everything, so running it through the user path would liquidate a position
  meant only to be trimmed (`_byDecider`). `user` rows are cancellable; `monitor` rows are **not** —
  the stop is still breached, so dropping the row just re-queues it next tick.
- **Two deferral stores, merged by a READ.** `awaiting_market` on an entity (an entry whose plan is
  built) and `pending_actions` (an intent). `pendingWork.listWaiting` unions them into one row shape;
  neither is ever copied into the other, which would give one order two owners and two states to
  drift. `GET /api/pending-actions` exposes it; `POST /:id/execute` replays the action through the
  SAME `_trimItem`/`_exitItem`/`_addToItem` that first tried it, `POST /:id/cancel` drops it.
- **The market-open sweep drains both stores** and posts ONE `queue_ready` card per USER, from Axl,
  pointing at the list — replacing a per-desk per-kind fan-out that put two cards in the same second.
  Exactly-once twice over: entities via `claimIf`, queued rows via `transition(…, { from: QUEUED })`
  (the default is "any OPEN state" and RELEASED *is* open, so without it two overlapping ticks each
  post a card).
- **A queued close freezes its position's exit checks** (`awaiting_market_close`, the rule
  `awaiting_manual_close` already had) — otherwise the still-true condition re-fires every poll and a
  stop and a target both look true on one stale candle. `awaiting_market_close` is NOT a variant of
  `awaiting_market`: the sweep's entity drain matches the latter exactly, so a deferred CLOSE is never
  promoted to `awaiting_confirm`.
- **Carve-outs.** Manual books are never gated (a Fill card is an instruction, not an execution).
  Crypto never defers. A failed queue write still BLOCKS the order — losing the row is a bookkeeping
  failure, sending the order anyway is a trading one.
- **Known gap:** no expiry. `STATES.EXPIRED` exists and nothing sets it, so an action whose venue
  never opens (delisted symbol, bad asset class) sits queued forever.

### Paper mode

- **Account binding is per-idea and explicit** (paper account picked in the selector, exactly one per
  idea). There is **no silent default** — the global toggle (`/api/paper/mode`) is a workspace VIEW
  switch only, never a router. An item with no account bound resolves to no venue; the authoring
  desk prompts the user to pick an account before the setup is finalized.
- Paper is a real broker adapter, so the same monitor + reconciler drive it unchanged. Fills come
  from the app's OHLCV feed (NOT cTrader); cost model = spread (bps) + commission per trade.
- Decided at **save time**: changing the view does not convert or freeze existing ideas.
- **Touch working orders fill on a sampled price.** The paper fill engine samples the Yahoo last quote
  (`latestMarkPrice`, ~3s fast cache; candle-close fallback for symbols Yahoo can't price) and fills a
  resting limit/stop the first sweep price crosses the level. This is a touch approximation — a spike
  that reverts inside a ~3s window can be missed. Only paper working orders (`touch` exits/entries) go
  through this path; `structured` exits still fire at candle close via the monitor.
- `trades` (append-only) captures BOTH paper and live, tagged `mode: 'paper' | 'live'`. Idea-linked
  fills are captured by the reconciler; a paper position with **no matching idea** is still captured
  directly (`captureOpenBare`, idealess fallback — mutually exclusive with the idea path, no double
  capture) so every closed paper trade appears in trade history.

### Pulling a resting order back

Two kinds of entry rest AT the broker before they are a position: an idea's stop-market entry
(`status:'resting'`) and a setup's confirmed LIMIT entry (`status:'hit'`, `orderState:'placed'`).
Neither is delete-locked — only a live `long`/`short` position is — so **every path that stops an
entity claiming an order must first cancel it**, or the order fills later with nothing tracking it
and the reconciler has no entity to match the fill against.

The paths, all of which go through `restingOrders.cancelRestingEntryOrders` (cancel every leg with
an `orderId` and no `positionId`; a leg that already became a position is never cancelled):

| Trigger | Path |
|---|---|
| delete the entity | the crud's `onBeforeDelete`, which runs only once not_found / forbidden / in_position have passed |
| disarm (`hit`/`resting` → `waiting`) | the status patch itself — this is what the UI's disarm button sends |
| explicit disarm | `POST /api/setups/:id/disarm` |
| expiry / validity breach | Talos's own `_disarmLimit` |

A disarmed setup returns to `waiting` with every armed field cleared (`setup.schema.disarmedSetupPatch`
— one list, so a field added to one path cannot be forgotten by the others). Re-arming is always the
user's separate act; nothing silently goes back to watching.

### Venue gate

Every monitored idea must have a venue. If a child resolves to `broker == null` (no account resolved and
paper off), `saveIdea` **rejects** it (`{ok:false, reason:'no_venue'}` → HTTP 422) and the monitor skips any
`broker === null` idea. The *primary* gate is agent-level (setup won't proceed without a marked account/paper);
this is the backstop. (Legacy ideas predating the `broker` field are `undefined`, not `null`, and are untouched.)

### Symbol normalization + getTicker

The app speaks one **canonical asset** per instrument. `brokerSymbol.service.js` renames only genuine
index-future↔cash-CFD aliases per broker (cTrader `NQ↔US100`, `ES↔US500`, `YM↔US30`, `RTY↔US2000`);
everything else resolves by identity. Paper uses canonical symbols unchanged. At fork time the persisted
`brokerSymbol` is the broker's **real** tradable name, resolved by `adapter.resolveSymbol` (getTicker) against
the live symbol list (`NQ`→static `US100`→broker `US100.cash`), falling back to the static map on
unsupported/unreachable/not-listed. Cross-account suffixes (`.cash`/`.spot`) resolve tolerantly.

### Native price space (basis conversion)

A broker may price an instrument differently from the real-market reference the user analyzes: cTrader trades
the Nasdaq-100 as the **US100 cash CFD**, but levels are read off the **NQ future** — a ~227pt basis. Only
**index futures** carry such a gap (oil/gold/stocks ≈ the same instrument the broker lists → ~0).

- **Measured once, at fork.** `computeBasisOffset` = `yahooClose(cashIndex) − yahooClose(future)` (e.g. `^NDX − NQ=F`,
  both settled daily closes → delay-free, alignment-free). Persisted as `idea.basisOffset` (a scalar; `0` for
  everything that isn't an aliased index future, so a no-op elsewhere).
- **Conditions are never rewritten** — they stay in the authored (real) price space.
- **Monitor:** the primary instrument's candles come from the broker (`capabilities().ohlcv`) and are shifted by
  `−basisOffset` (O/H/L/C only) into the authored space, so conditions compare unchanged. Cross-asset legs / paper /
  no-broker use the app feed. (Broker-served candles are also cost-free vs the paid app feed.)
- **Execution:** order prices are shifted by `+basisOffset` into the broker's space, and that happens at EVERY price
  boundary through the one helper `brokerPrice.applyOffset` — placement (`buildExitOrder`), the resting entry, an
  in-position stop/target edit (`armExitsInPosition`) and a Talos `move_stop` amend. Persisted
  `entryTriggerPrice` / `exitOrders.price` stay REAL (the app shows real prices; the broker order holds the shifted
  price — surfaced by a "trades as US100" pill). **Adapters round, never shift:** a price arriving at an adapter is
  already in the broker's space. The second, adapter-side mechanism (`referenceQuote`, a spot-mid shift) had been
  neutralised to always-null and was removed outright on 2026-09-15 — two mechanisms for one basis is exactly where
  the two unshifted paths above came from.

---

## 6. Key collections

- **`entities`** — the central document, ONE collection with a `kind` discriminator (`idea` ·
  `portfolio_item` · `setup`; the enum also carries an archived kind). The name is written down once, in
  `services/entity/entityCollection.js#ENTITIES`, and every reader imports it — the P2b cutover
  from `ideas` was a one-line change because of that, and `tests/unit/collectionNames.test.js`
  fails the build on any collection name typed inline at a call site. Fields: status, direction,
  condition trees, timeframes, invalidation, brokerOrders, exitOrders, allocationRatio, portfolioId,
  broker, accounts, `brokerSymbol` (getTicker-resolved), `basisOffset` (fork-measured price shift,
  0 unless aliased index future), `groupId` (multi-broker fork display)…
  - The legacy `ideas` collection still exists in Mongo holding abandoned pre-cutover documents.
    Nothing reads it. It is queued to be archived and dropped.
- `trades` — append-only point-in-time capture of each opened/closed idea (paper + live).
- (`echo_events`, `echo_intake`, `echo_templates`, `echo_handoffs` — Echo's, deleted with him 2026-11-30.)
- `situation_runs` · `situation_states` · `situation_nodes` · `situation_links` · `situation_dropped` · `situation_industries` ·
  `situation_forecasts` · `situation_outside` · `situation_sector_states` — the situation network, one document per record per run (`run_id`); a run is
  written whole and then marked complete (`services/situation/store.js`). `situation_watch` — the news watcher's state;
  `situation_control` — the plain-question control per date. `industry_reactions` (engine db) — the declared past events.
- `stock_profiles` — Proteus v2's profile per symbol (`{ symbol, version, scales: {day, swing, long}, built: {day, swing, long} }`),
  the house's; each scale valid 7 days (the day scale 1 day) from its `built` stamp; a version bump rebuilds
  (`services/stockProfile.service.js`). Replaced ~~`proteus_profiles`~~ 2026-11-21 (dropped on axl_dev; prod pending).
- `journal` — the monitor's record for a `setup`, one row per READ plus the code-written events
  (`entry`, `exit`, `invalidation`, `pre_active`): `{ entityId, at, reason, price, rung, verdict,
  note, conditions[{id, met, note}], tools[], fired?, armed[], proposal?, next_check_at }`.
  Uncapped, indexed `{ entityId, at: -1 }`, owned by `services/journal.service.js`; the writers are
  `dueLoop.makePersist` and `entityRepo.finalizeClose`. It replaced `monitor_state.timeline[]`
  (2026-09-17) — at one row per candle the record cannot ride the envelope every list fetch
  carries, and a cap contradicted "describe every read".
- `coverage` — **RETIRING (2026-12-05, prometheus-company-layer.md §11):** nothing new is written and its monitor is
  stopped; every reader moved to the house analyst's trades (`situation_trades`); code and data go at steps 6–7. Was: the Analyst's living per-name research thesis (one doc per user+symbol): the variant
  perception (`thesis`), `rating`, OUR `price_target` + `estimates` vs consensus, the `gap` (our PT vs
  the Street — the edge), monitorable `kill_criteria`, `status` (active│thesis_broken│target_hit│retired│
  watchlist), and an append-only `revisions[]` history. `compute_valuation` (deterministic, `services/
  valuation.engine.js`) fills the PT/gap; the coverage monitor (2026-07-22 to 2026-12-05, DELETED with the old coverage, §11)
  re-checked every thesis ~daily. Buy-side
  research — NOT an execution-tier entity, watched by its own monitor rather than Talos or Themis.
- `pending_actions` — the OFF-HOURS QUEUE (§5): one row per decision confirmed while the venue was
  shut. An intent, not an entity — `{ userId, origin{kind,id,label}, action{verb,…}, queuedBy,
  cancellable, state }`, idempotent per `(user, entity, verb)`. Lifecycle `QUEUED → RELEASED
  --claim--> EXECUTING → DONE`, unwinding to RELEASED on failure. Never joined into the entity it
  acts on; unioned with parked entities only by the `listWaiting` READ.
- `paperAccounts` / `paperPositions` / `paperOrders` — the virtual broker store.
- `chat_conversations` / `chat_messages` — social DM + bot notifications; one notify bot per agent
  (`BOT_IDS`, which also keeps the id of an archived desk so its old cards still render). A RETIRED
  bot's thread is kept but hidden from `getConversations` (`RETIRED_BOT_IDS` — `idea`).
  `chat_messages.type`/`payload` drive the typed notification cards (setup_invalidation,
  setup_manage, portfolio_review, manual_entry/exit, entry_confirm, queue_ready — see §2);
  `chat_messages.dismissed`/`dismissOutcome` persist the handled state of an actionable card.
- `threads` — unified agent conversation threads (idea / portfolio / scanner). A conversation gets a
  subject-independent `threadId` at the start and moves through three tiers: **trivial** (below the
  agent's substantive floor — `thread.util.isSubstantive` over the agent's *emitted phase*, not
  content → never saved), **draft** (`saveDraft`; TTL-expired via `expiresAt` + LRU-capped per user),
  **linked** (`linkToArtifact` stamps `subjectId` to the generated idea/portfolio/scan and clears the
  TTL). Since the unified chat (phase 9, 2026-10-20) only Pythia's panel writes threads, client-side
  through `/api/threads`; every other desk talks in the session, and its old threads were moved onto the entities
  they produced (`agent_contexts`, scripts/migrate-unified-chat.mjs).
- A book's document (`portfolio_books`, renamed from `portfolio_chats`) holds the BOOK — lifecycle, mandate, thesis,
  reviews, Themis state — and no chat since phase 9: Atlas's conversation is sealed onto the book (`agent_contexts`).
  `scanner_chats` never existed on axl_dev or prod by the time the migration ran.

---

## 7. Auth & exposure

- JWT in an httpOnly cookie; `requireAuth` guards most routes. `req.user._id` is the custom string id.
- **Two roles, `trader` (default) and `admin`** (`users.role`, minted into the token at sign-in;
  `scripts/set-admin-role.mjs <username> --apply`). `requireAdmin` (403) is on `/api/strategy`'s writes (the
  stream and publishing — the industry reads are open to every user since 2026-10-05), (the coverage writes and the research queue under `/api/analyst` went 2026-12-05). (Aether's chat + discovery went with the
  event board, 2026-11-18.)
  Mentor, setups and trade-ideas routes are never role-gated (`tests/unit/adminGate.test.js`
  pins both facts). Social-chat feeds of the admin desks (`ADMIN_BOT_IDS`: `strategy`, `analyst`)
  are delivered to admins only and hidden from a non-admin on list and on read-by-id. Axl is told the
  role in its prompt tail and the controller drops an admin desk from a trader's route. The full
  matrix: `docs/desks/roles-and-sourcing.md`.
- **Authed (cost/abuse guard):** transcribe.
- **Unauthenticated, deliberately:** the broker OAuth callback (identity comes from the signed
  state) and `GET /api/health` + `GET /api/health/ready`. The probes are therefore thin: outside
  development they report a loop COUNT rather than the roster, because an anonymous endpoint should
  not enumerate a system's internals and the count is what actually answers "did the fleet come
  up?".
- **Liveness and readiness are not the same question and must not share an answer.** Liveness stays
  `200` while the process drains — a failing liveness probe means "restart this container", which
  turns an orderly deploy into a hard kill. Readiness goes `503` the moment shutdown begins, so the
  load balancer stops routing BEFORE `server.close()` starts refusing sockets. Both write with
  `.end()` under `Cache-Control: no-store`: `res.json()` computes an ETag, the readiness body is
  byte-identical call to call, and a probe sending `If-None-Match` would get a `304` with no body —
  which reads as an outage.
- **Three rate limiters** (`middleware/rateLimit.middleware.js`), each answering a different threat:
  a blanket per-IP ceiling on `/api` (a runaway backstop, not a quota), a tight per-IP limit on
  auth (the credential-stuffing gate), and one on the desk STREAMS — the only one that is a COST
  ceiling, because every agent turn buys tokens. `tests/unit/agentLimiterCoverage.test.js` fails
  the build when a streaming endpoint is added without one. `RATE_LIMIT_DISABLED` is opt-in and
  logged loudly at boot. **The health probes mount ahead of all three** — a probe running every few
  seconds must never spend a user's budget, and a limiter that `429`s the health check reads to the
  platform as an outage.
- **Security headers are hand-rolled** (`middleware/securityHeaders.middleware.js`), not helmet —
  read the file for why a CSP is deliberately absent.

---

## 8. Workspaces & venue awareness

### The three workspaces

`live` · `paper` · `manual` are the **book the user is standing in**. Siblings, not a toggle plus a
special case:

| Workspace | Money | Who executes | How it is derived |
|---|---|---|---|
| `live` | real | the app, at a connected broker (cTrader; IBKR in progress) | the default |
| `paper` | simulated | the app, against live prices | `listConnections().paper` — the paper `enabled` flag |
| `manual` | **real**, at an institution the app cannot reach | **the user**, at their bank; they confirm the fill here | the user's stored choice |

**Manual is paper's twin in everything the app does** — same virtual account store, same marks off
live prices, same condition monitoring, same journal (it inherits paper's Layer A and swaps only the
fill engine for a user-confirmation loop). Exactly two things separate it from paper: the money is
real, and execution is external. One thing separates it from live: the numbers are the user's word,
not a broker read — an adopted book's balances and cost basis are what they told us.

**Resolution rule** (`api/workspace/workspace.model.js#resolveWorkspace`, mirrored verbatim in the
frontend's `useWorkspaceMode`): the paper flag WINS over anything stored; otherwise a stored
`manual` means manual; otherwise live.

Manual is broker-less, so unlike paper it has **no connection flag to derive itself from**. The
choice is persisted per user (`user_workspace`) and served by `GET`/`PUT /api/workspace` →
`{ workspace, stored }`. Before that record existed the server read every manual user as live.

### What is scoped, and what is shared

An entity belongs to a workspace **if it binds to an account**:

- **scoped** — `setup` and `portfolio`. Each is real money or simulated money and never both,
  so mixing them into one list is not an answer. A book carries `modes[]` rather than one value: a
  book appended to across a workspace switch is genuinely mixed and shows in **every** workspace it
  holds something in, because listing it in only one makes the other half unreachable.
- **shared** — scans, coverage, the house forecast, and the market brief. Research binds to no
  account. There is nothing to scope them by and nothing gained by trying.

Enforced in both places it is visible: `listWatchedItems({ workspace })` for what the desks report,
and `inWorkspace()` over every list on the frontend.

**The workspace is a UI/authoring scope and NEVER an engine filter.** The monitors and the
reconciler process every mode regardless — a live stop must fire while the user is looking at paper.

### The venue block — every desk, every turn

`get_trading_context` was wired into every agent and desks still opened turns asking "are we in paper
or live?". A tool is an invitation, and a model mid-thought declines it. So the four venue facts are
**pushed** into every turn instead of waited for (`buildVenueSection`), and `VENUE_RULE` — one of
the three shared voice rules authored together in `services/agentUtils.js` (`LANGUAGE_RULE` ·
`VENUE_RULE` · `BREVITY_RULE`) — states that asking anyway is a failure:

1. the current workspace, 2. the connected live broker, 3. every account, 4. **available to deploy**.

It forbids asking for FACTS, never deciding with them — which account fits and whether the cash
supports the trade remain the desk's own judgment.

- **Placement is load-bearing.** The block rides the last user message (`attachTurnContext`), not the
  system prompt: free cash moves whenever anything fills, and a volatile system block sits ahead of
  the whole conversation in the cache prefix.
- **Positions and P&L are deliberately excluded** — they move every tick and are the bulk of the
  tokens. That is what `get_trading_context` is still for.
- **Excluded desks:** Pythia and the market brief. Both write for every user at once, so neither has
  a book to report; neither carries the venue tools either, for the same reason.
- **A failed read says so.** Silence would let a desk invent a mode; the block reports the failure and
  forbids both guessing and asking the user to fill the gap.

### Available to deploy ≠ balance

Sizing must use **free cash**: the balance minus what open positions already tie up. A virtual
account's cash is never debited when a position opens, so only the adapter derives it — reading the
account documents directly (which `getTradingContext` once did for paper/manual) yields no
`freeMargin` at all, and every desk silently falls back to balance and spends the same money twice.
Where a venue genuinely does not report it, that absence is stated rather than papered over.

---

## 9. Agent voice — the three shared rules

Three rules are authored ONCE in `services/agentUtils.js` and appended to a desk's **base** prompt
(never to a mode/profile fragment — those are concatenated onto the base and would repeat it). They
are single-sourced for the same reason each time: seven copies of a sentence about tone is seven
chances for one to drift, and a rule a user meets differently at two desks is worse than no rule.

| Rule | Says | Reaches |
|---|---|---|
| `LANGUAGE_RULE` | English by DEFAULT, switched only by an explicit request | replies **AND** saved prose — a thesis, a rationale, kill-criteria, card copy |
| `VENUE_RULE` | the venue is GIVEN; asking for it is a failure (§8) | every desk that has a user |
| `BREVITY_RULE` | ≤4 sentences, one idea each, bullets at 3+ items, lead with the answer | the spoken REPLY **only** |

- **The caps must stay NUMBERS.** "Be concise" is a preference and the model reads it as one: it
  holds for two turns and dissolves into the register around it. Four sentences is checkable in a
  way that "focused" is not.
- **Length is the only thing being cut, never the substance.** An answer that came in under four
  sentences by dropping the risk, the number or the objection is a WORSE answer, not a shorter one.
  That clause is deliberately the longest line in the rule. Depth on request is not a violation.
- **The two exclusion boundaries are opposite, and that is the point.** `LANGUAGE_RULE`
  deliberately REACHES saved prose (a headless coverage re-model once rewrote an English thesis in
  Portuguese with nobody asking — a run with no conversation to read a language off cannot bind to
  "the language of the conversation"). `BREVITY_RULE` deliberately does NOT: a `thesis`,
  `kill_criteria` or `analysis` is written to its own schema's spec and a four-sentence cap clips
  it into uselessness.
- **Who gets what.** Five desks take all three. `strategy` (Pythia) takes LANGUAGE + BREVITY but
  **not** VENUE — a broadcast has no user whose venue could be read, and it carries no venue tools
  either. The market brief takes LANGUAGE alone: it is an authored 250–350 word broadcast, and a
  four-sentence cap would fight its spec directly.

---

## 10. Operations — one instance runs the loops

**The background loops run on exactly one process, and since 2026-08-18 that is enforced rather
than documented.** Before it, a `replicas: 2` in a file that is not in this repo silently gave you
two of every loop, including two reconcilers cancelling each other's exit orders.

- **A Mongo lease decides** (`services/instanceLock.service.js`). The winner calls
  `startBackgroundLoops()`; a second process wins nothing, starts no loops, says so, and still
  serves HTTP. Tuned by `INSTANCE_LEASE_TTL_MS` / `INSTANCE_LEASE_RENEW_MS`.
- **Losing the lease stands the loops back down.** A Mongo blip or a long GC pause is enough, and by
  then another process may legitimately hold it — standing down is what stops there being two
  reconcilers for the length of the outage.
- **The lock is not awaited at boot.** A database that is slow or down must not hold up the HTTP
  listener; the lock retries on its own interval and the loops start whenever the lease becomes
  winnable.
- **It buys SAFETY, NOT SCALE.** `chatWs`'s socket registry is per-process request-path state, so a
  user served by the follower still misses the cards the leader emits. **A green lease is not
  permission to raise a replica count** — read `docs/architecture/single-instance.md` first.
- **Every loop is registered, or it does not run.** `startLoop` (`services/lifecycle.service.js`)
  starts a service AND registers it for shutdown, and **refuses a service with no `stop()`**. Each
  of the twelve already exported one that nothing ever called: on SIGTERM the loops kept ticking
  while the HTTP server drained, so a deploy could kill the reconciler part-way through placing an
  exit. Registration is what makes `stopLoops()` writable — and makes a thirteenth loop one line
  that cannot forget to be shut down.
